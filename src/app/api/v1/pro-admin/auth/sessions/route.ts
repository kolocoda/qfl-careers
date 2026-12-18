import { NextRequest } from "next/server";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { sessions, staffPasskeys } from "@/db/schema";
import { getSessionIdleTimeoutMs, requireStaffRequest, revokeAllSessionsForUser } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictQuery } from "@/lib/security/input-guard";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const deleteQuerySchema = z
  .object({
    sessionId: z.string().max(80).optional(),
    all: z.enum(["true", "false"]).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "auth:sessions:list");
    const db = await getDb();
    const now = new Date();
    const minLastActive = new Date(now.getTime() - getSessionIdleTimeoutMs());
    const rows = await db
      .select({
        id: sessions.id,
        passkeyId: sessions.passkeyId,
        passkeyLabel: staffPasskeys.label,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        lastActiveAt: sessions.lastActiveAt,
        expiresAt: sessions.expiresAt,
        stepupVerifiedUntil: sessions.stepupVerifiedUntil,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .innerJoin(staffPasskeys, and(eq(staffPasskeys.id, sessions.passkeyId), eq(staffPasskeys.userId, sessions.userId)))
      .where(
        and(
          eq(sessions.userId, session.userId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now),
          gt(sessions.lastActiveAt, minLastActive)
        )
      )
      .orderBy(desc(sessions.lastActiveAt));

    return jsonOk(
      {
        sessions: rows.map((r) => ({
          ...r,
          isCurrent: r.id === session.sessionId,
        })),
      },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "auth:sessions:revoke");
    const parsed = parseStrictQuery(req, deleteQuerySchema);
    const ip = getClientIp(req);
    const ua = req.headers.get("user-agent");
    const db = await getDb();

    if (parsed.all === "true") {
      await revokeAllSessionsForUser(session.userId);
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "auth:sign_out_everywhere",
        entityType: "user",
        entityId: session.userId,
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ revokedAll: true });
    }

    const targetId = parsed.sessionId || session.sessionId;
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, targetId), eq(sessions.userId, session.userId)));

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "auth:revoke_session",
      entityType: "session",
      entityId: targetId,
      ipAddress: ip,
      userAgent: ua,
    });

    return jsonOk({ revokedSessionId: targetId });
  } catch (err) {
    return handleApiError(err, req);
  }
}
