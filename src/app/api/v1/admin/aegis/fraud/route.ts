import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { applications, fraudFlags, users } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    flagId: z.string().min(1).max(80),
    status: z.enum(["open", "confirmed_fraud", "dismissed"]),
    notes: z.string().max(1000).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:fraud:list");
    const db = await getDb();
    const rows = await db
      .select({
        flag: fraudFlags,
        appRef: applications.receiptRef,
        contact: applications.contactSnapshot,
        reviewerName: users.name,
      })
      .from(fraudFlags)
      .leftJoin(applications, eq(fraudFlags.applicationId, applications.id))
      .leftJoin(users, eq(fraudFlags.reviewedBy, users.id))
      .orderBy(desc(fraudFlags.createdAt))
      .limit(150);

    return jsonOk({
      items: rows.map((r) => ({
        id: r.flag.id,
        applicationId: r.flag.applicationId,
        applicationRef: r.appRef ?? null,
        candidateName: r.contact?.fullName ?? null,
        flagType: r.flag.flagType,
        severity: r.flag.severity,
        reason: r.flag.reason,
        evidenceJson: r.flag.evidenceJson,
        status: r.flag.status,
        reviewerName: r.reviewerName ?? null,
        reviewedAt: r.flag.reviewedAt?.toISOString() ?? null,
        notes: r.flag.notes ?? null,
        createdAt: r.flag.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function PATCH(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const { session } = await requireStaffRequest(req, { requireAegisManage: true }, "aegis:fraud:review");
    const parsed = await parseStrictJson(req, patchSchema, { skipInjectionScanFields: ["notes"] });
    const db = await getDb();

    await db
      .update(fraudFlags)
      .set({
        status: parsed.status,
        reviewedBy: session.userId,
        reviewedAt: new Date(),
        ...(parsed.notes !== undefined ? { notes: parsed.notes } : {}),
      })
      .where(eq(fraudFlags.id, parsed.flagId));

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: `aegis:fraud_${parsed.status}`,
      entityType: "fraud_flag",
      entityId: parsed.flagId,
      metadata: { status: parsed.status },
      ipAddress: ip,
      userAgent: ua,
    });

    return jsonOk({ ok: true });
  } catch (err) {
    return handleApiError(err, req);
  }
}
