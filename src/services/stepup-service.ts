import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { sessions, staffPasskeys } from "@/db/schema";
import { AuthError, type StaffSession } from "@/lib/auth";

export const STEPUP_ELEVATION_WINDOW_MS = 10 * 60_000;

export async function getStepUpStatus(session: StaffSession) {
  const db = await getDb();
  const now = new Date();
  const [row] = await db.select({ until: sessions.stepupVerifiedUntil }).from(sessions)
    .innerJoin(staffPasskeys, and(eq(staffPasskeys.id, sessions.passkeyId), eq(staffPasskeys.userId, sessions.userId)))
    .where(and(eq(sessions.id, session.sessionId), eq(sessions.userId, session.userId),
      isNull(sessions.revokedAt), gt(sessions.expiresAt, now), gt(sessions.stepupVerifiedUntil, now)));
  return {
    elevated: Boolean(row?.until),
    elevatedUntil: row?.until?.toISOString() ?? null,
    remainingSeconds: row?.until ? Math.ceil((row.until.getTime() - now.getTime()) / 1000) : 0,
    pendingChallengeExpiresAt: null,
  };
}

// This guard always runs before the protected mutation. The UI can retry once after WebAuthn.
export async function requireStepUp(session: StaffSession, _actionName: string, _clientIp?: string) {
  if (!(await getStepUpStatus(session)).elevated) {
    throw new AuthError(403, "STEPUP_REQUIRED", "Verify your passkey to continue.");
  }
}
