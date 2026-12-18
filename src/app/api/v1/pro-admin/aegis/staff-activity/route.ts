import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { sessions } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { escapeCsvCell } from "@/lib/documents";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson, parseStrictQuery } from "@/lib/security/input-guard";
import {
  getStaffUserActivityTrail,
  listStaffActivityOverview,
} from "@/services/aegis-service";
import { recordChainedAuditLog } from "@/services/security-events-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const getQuerySchema = z
  .object({
    userId: z.string().max(80).optional(),
    actionQuery: z.string().max(100).optional(),
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
    limit: z.coerce.number().int().min(10).max(200).optional(),
    format: z.enum(["json", "csv"]).optional(),
  })
  .strict();

const postSchema = z
  .object({
    action: z.literal("revoke_session"),
    sessionId: z.string().min(1).max(80),
    targetUserId: z.string().min(1).max(80),
  })
  .strict();

/**
 * Super-Admin-only Staff Activity & Login Audit Trail endpoint (Phase 6b).
 * Strictly locked to `roles: ["admin"]` — hidden and 403 for all other roles.
 */
export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin"] },
      "aegis:staff_activity"
    );
    const parsed = parseStrictQuery(req, getQuerySchema);

    if (parsed.userId) {
      const detail = await getStaffUserActivityTrail(
        parsed.userId,
        session,
        {
          actionQuery: parsed.actionQuery,
          from: parsed.from,
          to: parsed.to,
          limit: parsed.limit,
        },
        ip
      );
      if (!detail) {
        return jsonOk({ error: { code: "NOT_FOUND", message: "Staff user not found." } }, 404);
      }

      if (parsed.format === "csv") {
        await requireStepUp(session, "aegis:staff_activity:export", ip);
        const header = ["Timestamp", "Action", "Entity Type", "Entity ID", "IP Address", "Metadata"];
        const rows = detail.actions.map((a) =>
          [
            a.createdAt,
            a.action,
            a.entityType,
            a.entityId,
            a.ipAddress ?? "",
            JSON.stringify(a.metadata ?? {}),
          ]
            .map(escapeCsvCell)
            .join(",")
        );
        return new NextResponse([header.join(","), ...rows].join("\n"), {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="staff-audit-trail-${detail.user.id}.csv"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      return jsonOk(detail);
    }

    const staff = await listStaffActivityOverview();
    return jsonOk({ staff });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin"] },
      "aegis:staff_activity:revoke_session"
    );
    await requireStepUp(session, "aegis:staff_activity:revoke_session", ip);
    const parsed = await parseStrictJson(req, postSchema);

    const db = await getDb();
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, parsed.sessionId));

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "staff_activity:revoke_session",
      entityType: "session",
      entityId: parsed.sessionId,
      metadata: { targetUserId: parsed.targetUserId },
      ipAddress: ip,
      userAgent: ua,
    });

    return jsonOk({ revoked: true });
  } catch (err) {
    return handleApiError(err, req);
  }
}
