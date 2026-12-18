import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { sessions } from "@/db/schema";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { AuthError, computeEffectiveSessionTiming, requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { getAegisTopbarStatus } from "@/services/aegis-service";
import { getUnreadNotificationCount } from "@/services/notifications-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Passive top-bar status endpoint (uses touchLastActive: false so background polling
 * never extends idle timeout or corrupts Staff Activity "Last seen").
 */
export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "topbar:status", { touchLastActive: false });
    const rl = await checkRateLimitAsync(`topbar:${session.sessionId}`, 30, 60_000, {
      ip: getClientIp(req),
      path: req.nextUrl.pathname,
      method: "GET",
      userId: session.userId,
    });
    if (!rl.allowed) {
      throw new AuthError(429, "RATE_LIMITED", "Too many status requests.");
    }

    const caps = getAdminCapabilities(session);
    const db = await getDb();

    const [sessionRowList, unreadCount, aegis] = await Promise.all([
      db
        .select({ expiresAt: sessions.expiresAt, createdAt: sessions.createdAt })
        .from(sessions)
        .where(and(eq(sessions.id, session.sessionId), eq(sessions.userId, session.userId)))
        .limit(1),
      getUnreadNotificationCount(session),
      caps.canViewAegis ? getAegisTopbarStatus() : Promise.resolve(null),
    ]);

    const row = sessionRowList[0];
    const fallbackExp = session.sessionExpiresAt ?? new Date(Date.now() + 60 * 60_000).toISOString();
    const fallbackAbs = session.sessionAbsoluteExpiresAt ?? fallbackExp;
    const timing = row
      ? computeEffectiveSessionTiming(row.expiresAt, row.createdAt, new Date())
      : {
          effectiveExpiresAt: fallbackExp,
          absoluteExpiresAt: fallbackAbs,
          remainingMs: Math.max(0, new Date(fallbackExp).getTime() - Date.now()),
          idleRemainingMs: Math.max(0, new Date(fallbackExp).getTime() - Date.now()),
          absoluteRemainingMs: Math.max(0, new Date(fallbackAbs).getTime() - Date.now()),
          boundedBy: session.sessionBoundedBy ?? ("idle" as const),
          idleTimeoutMs: session.sessionIdleTimeoutMs ?? 60 * 60_000,
          serverNow: new Date().toISOString(),
        };

    return jsonOk(
      {
        session: timing,
        notifications: { unreadCount },
        ...(aegis ? { aegis } : {}),
      },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch (err) {
    return handleApiError(err, req);
  }
}
