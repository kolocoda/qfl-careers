import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { blockedIps, ipAllowlist } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  isIpAllowlisted,
  recordChainedAuditLog,
  refreshIpPolicyCaches,
} from "@/services/security-events-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ipOrCidrRegex = /^[0-9a-fA-F:.]{2,45}(?:\/\d{1,3})?$/;

const postSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("block"),
      ipOrCidr: z.string().regex(ipOrCidrRegex, "Enter a valid IPv4, IPv6, or CIDR address."),
      reason: z.string().min(3).max(300),
      durationMinutes: z.number().int().min(5).max(525_600).nullable().optional(), // null = permanent (manual only)
      sourceEventId: z.string().max(80).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("unblock"),
      blockId: z.string().min(1).max(80),
      reason: z.string().max(300).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("allowlist_add"),
      ipOrCidr: z.string().regex(ipOrCidrRegex, "Enter a valid IPv4, IPv6, or CIDR address."),
      label: z.string().min(2).max(120),
    })
    .strict(),
  z
    .object({
      action: z.literal("allowlist_remove"),
      allowlistId: z.string().min(1).max(80),
    })
    .strict(),
]);

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:blocks:list");
    await refreshIpPolicyCaches(true);
    const db = await getDb();
    const [blocks, allow] = await Promise.all([
      db.select().from(blockedIps).orderBy(desc(blockedIps.createdAt)).limit(200),
      db.select().from(ipAllowlist).orderBy(desc(ipAllowlist.createdAt)).limit(100),
    ]);
    return jsonOk({
      blockedIps: blocks.map((b) => ({
        ...b,
        expiresAt: b.expiresAt?.toISOString() ?? null,
        unblockedAt: b.unblockedAt?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
      })),
      allowlist: allow.map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const { session } = await requireStaffRequest(req, { requireAegisManage: true }, "aegis:blocks:mutate");
    const parsed = await parseStrictJson(req, postSchema, { skipInjectionScanFields: ["reason", "label"] });
    const db = await getDb();

    if (parsed.action === "block") {
      if (await isIpAllowlisted(parsed.ipOrCidr)) {
        return jsonOk(
          { error: { code: "IP_ALLOWLISTED", message: "Cannot block an allowlisted IP address. Remove it from the allowlist first." } },
          409
        );
      }
      const id = newId("blk");
      const expiresAt =
        parsed.durationMinutes === null
          ? null
          : new Date(Date.now() + (parsed.durationMinutes ?? 60) * 60 * 1000);

      await db.insert(blockedIps).values({
        id,
        ipOrCidr: parsed.ipOrCidr.trim(),
        reason: parsed.reason.trim(),
        sourceEventId: parsed.sourceEventId || null,
        createdBy: session.userId,
        expiresAt,
        status: "active",
      });
      await refreshIpPolicyCaches(true);
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "aegis:ip_blocked",
        entityType: "blocked_ip",
        entityId: id,
        metadata: { ipOrCidr: parsed.ipOrCidr, expiresAt: expiresAt?.toISOString() ?? "permanent" },
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ id, status: "active" }, 201);
    }

    if (parsed.action === "unblock") {
      await requireStepUp(session, "aegis:ip_unblock", ip);
      await db
        .update(blockedIps)
        .set({ status: "unblocked", unblockedBy: session.userId, unblockedAt: new Date() })
        .where(eq(blockedIps.id, parsed.blockId));
      await refreshIpPolicyCaches(true);
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "aegis:ip_unblocked",
        entityType: "blocked_ip",
        entityId: parsed.blockId,
        metadata: { reason: parsed.reason || null },
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ unblocked: true });
    }

    if (parsed.action === "allowlist_add") {
      await requireStepUp(session, "aegis:allowlist_add", ip);
      const id = newId("allow");
      await db
        .insert(ipAllowlist)
        .values({
          id,
          ipOrCidr: parsed.ipOrCidr.trim(),
          label: parsed.label.trim(),
          createdBy: session.userId,
        })
        .onConflictDoNothing();
      await refreshIpPolicyCaches(true);
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "aegis:allowlist_add",
        entityType: "ip_allowlist",
        entityId: id,
        metadata: { ipOrCidr: parsed.ipOrCidr, label: parsed.label },
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ id }, 201);
    }

    // allowlist_remove
    await requireStepUp(session, "aegis:allowlist_remove", ip);
    await db.delete(ipAllowlist).where(eq(ipAllowlist.id, parsed.allowlistId));
    await refreshIpPolicyCaches(true);
    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "aegis:allowlist_remove",
      entityType: "ip_allowlist",
      entityId: parsed.allowlistId,
      ipAddress: ip,
      userAgent: ua,
    });
    return jsonOk({ removed: true });
  } catch (err) {
    return handleApiError(err, req);
  }
}
