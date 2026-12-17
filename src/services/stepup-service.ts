import crypto from "crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import { emailMessages, sessions, stepupChallenges } from "@/db/schema";
import { AuthError, type StaffSession } from "@/lib/auth";
import { newId, sha256, timingSafeEqualStr } from "@/lib/crypto";
import { dispatchEmailMessage } from "@/lib/email";
import { checkRateLimit } from "@/lib/rate-limit";
import { emitSecurityEvent, recordChainedAuditLog } from "./security-events-service";

export const STEPUP_OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const STEPUP_ELEVATION_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_OTP_ATTEMPTS = 5;

function generateNumericOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(sessionId: string, userId: string, code: string): string {
  // Bind OTP hash cryptographically to both userId and sessionId
  return sha256(`stepup:${userId}:${sessionId}:${code.trim()}`);
}

/**
 * Generates a single-use 6-digit Step-Up OTP, hashes it at rest bound to (userId, sessionId),
 * emails it to the admin's registered address, and audit-logs the request.
 */
export async function requestStepUpOtp(
  session: StaffSession,
  clientIp: string,
  userAgent?: string | null
): Promise<{ challengeId: string; expiresAt: string; deliveryHint: string }> {
  const rl = checkRateLimit(`stepup_req:${session.userId}`, 5, 10 * 60_000, {
    ip: clientIp,
    userId: session.userId,
    path: "/api/v1/admin/auth/stepup",
    method: "POST",
  });
  if (!rl.allowed) {
    throw new AuthError(429, "RATE_LIMITED", "Too many Step-Up OTP requests. Please wait a few minutes.");
  }

  const code = generateNumericOtp();
  const challengeId = newId("stp");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + STEPUP_OTP_TTL_MS);
  const codeHash = hashOtp(session.sessionId, session.userId, code);

  const db = await getDb();
  const emailId = newId("mail");
  const deliveryKey = `stepup:${challengeId}`;

  await withTransaction(async (tx) => {
    await tx.insert(stepupChallenges).values({
      id: challengeId,
      userId: session.userId,
      sessionId: session.sessionId,
      codeHash,
      attempts: 0,
      expiresAt,
      ip: clientIp,
    });

    const subject = "QFL AEGIS Step-Up Verification Code (Valid 5 minutes)";
    const textBody = [
      `Hello ${session.name},`,
      "",
      `Your single-use Step-Up Authentication code is: ${code}`,
      "",
      "This code is bound to your active session and expires in 5 minutes.",
      `Request IP: ${clientIp}`,
      "",
      "If you did not request elevated admin access, revoke your sessions immediately in AEGIS Security.",
    ].join("\n");

    await tx.insert(emailMessages).values({
      id: emailId,
      deliveryKey,
      recipientEmail: session.email,
      recipientName: session.name,
      templateName: "aegis_stepup_otp",
      templateVersion: "1.0",
      subject,
      htmlBody: `<p>Hello ${session.name},</p><p>Your single-use Step-Up Authentication code is: <strong style="font-size:20px;letter-spacing:4px;">${code}</strong></p><p>Valid for 5 minutes and bound to your current session.</p>`,
      textBody,
      variables: { challengeId },
      status: "queued",
      sentBy: session.userId,
    });
  });

  // Deliver immediately (Resend in production, durable local mail-sink in dev/test)
  await dispatchEmailMessage(emailId).catch(() => {});

  await recordChainedAuditLog({
    actorId: session.userId,
    actorRole: session.role,
    action: "auth:stepup_requested",
    entityType: "stepup_challenge",
    entityId: challengeId,
    metadata: { expiresAt: expiresAt.toISOString() },
    ipAddress: clientIp,
    userAgent,
  });

  // Mask email hint e.g. a***@quantumforgelabs.com
  const [local, domain] = session.email.split("@");
  const deliveryHint = `${(local || "a").slice(0, 2)}***@${domain || "quantumforgelabs.com"}`;

  return {
    challengeId,
    expiresAt: expiresAt.toISOString(),
    deliveryHint,
  };
}

/**
 * Verifies a Step-Up OTP bound strictly to (userId, sessionId), enforcing single-use,
 * expiry (5m), attempt cap, and constant-time comparison. Grants 10-minute elevation window.
 */
export async function verifyStepUpOtp(
  session: StaffSession,
  code: string,
  clientIp: string,
  userAgent?: string | null
): Promise<{ elevatedUntil: string; remainingSeconds: number }> {
  const rl = checkRateLimit(`stepup_ver:${session.userId}`, 10, 10 * 60_000, {
    ip: clientIp,
    userId: session.userId,
    path: "/api/v1/admin/auth/stepup",
    method: "POST",
  });
  if (!rl.allowed) {
    throw new AuthError(429, "RATE_LIMITED", "Too many verification attempts. Request a new code later.");
  }

  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new AuthError(400, "INVALID_OTP_FORMAT", "Step-Up OTP must be a 6-digit numeric code.");
  }

  const db = await getDb();
  const now = new Date();
  const rows = await db
    .select()
    .from(stepupChallenges)
    .where(
      and(
        eq(stepupChallenges.userId, session.userId),
        eq(stepupChallenges.sessionId, session.sessionId),
        isNull(stepupChallenges.verifiedAt),
        gt(stepupChallenges.expiresAt, now)
      )
    )
    .orderBy(desc(stepupChallenges.createdAt))
    .limit(1);

  const challenge = rows[0];
  if (!challenge) {
    emitSecurityEvent({
      type: "invalid_token",
      severity: "medium",
      ip: clientIp,
      userId: session.userId,
      sessionId: session.sessionId,
      method: "POST",
      path: "/api/v1/admin/auth/stepup",
      matchedRule: "stepup_no_active_challenge",
    });
    throw new AuthError(401, "STEPUP_EXPIRED", "No active Step-Up code found or code expired. Request a new code.");
  }

  if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
    throw new AuthError(429, "STEPUP_ATTEMPTS_EXCEEDED", "Too many failed attempts on this code. Request a new code.");
  }

  const candidateHash = hashOtp(session.sessionId, session.userId, cleanCode);
  if (!timingSafeEqualStr(candidateHash, challenge.codeHash)) {
    await db
      .update(stepupChallenges)
      .set({ attempts: challenge.attempts + 1 })
      .where(eq(stepupChallenges.id, challenge.id));

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "auth:stepup_failed",
      entityType: "stepup_challenge",
      entityId: challenge.id,
      metadata: { attempts: challenge.attempts + 1 },
      ipAddress: clientIp,
      userAgent,
    });

    emitSecurityEvent({
      type: "invalid_token",
      severity: challenge.attempts + 1 >= 3 ? "high" : "medium",
      ip: clientIp,
      userId: session.userId,
      sessionId: session.sessionId,
      method: "POST",
      path: "/api/v1/admin/auth/stepup",
      matchedRule: "stepup_otp_mismatch",
    });

    throw new AuthError(401, "INVALID_STEPUP_CODE", "Invalid Step-Up verification code.");
  }

  const elevatedUntil = new Date(now.getTime() + STEPUP_ELEVATION_WINDOW_MS);

  await withTransaction(async (tx) => {
    // Mark challenge single-use consumed
    await tx
      .update(stepupChallenges)
      .set({ verifiedAt: now, elevatedUntil })
      .where(eq(stepupChallenges.id, challenge.id));

    // Grant elevated window on this specific session ONLY
    await tx
      .update(sessions)
      .set({ stepupVerifiedUntil: elevatedUntil })
      .where(eq(sessions.id, session.sessionId));
  });

  await recordChainedAuditLog({
    actorId: session.userId,
    actorRole: session.role,
    action: "auth:stepup_verified",
    entityType: "stepup_challenge",
    entityId: challenge.id,
    metadata: { elevatedUntil: elevatedUntil.toISOString() },
    ipAddress: clientIp,
    userAgent,
  });

  return {
    elevatedUntil: elevatedUntil.toISOString(),
    remainingSeconds: Math.round(STEPUP_ELEVATION_WINDOW_MS / 1000),
  };
}

export async function getStepUpStatus(session: StaffSession): Promise<{
  elevated: boolean;
  elevatedUntil: string | null;
  remainingSeconds: number;
  pendingChallengeExpiresAt: string | null;
}> {
  const db = await getDb();
  const now = new Date();
  const [sessRow] = await db
    .select({ stepupVerifiedUntil: sessions.stepupVerifiedUntil })
    .from(sessions)
    .where(eq(sessions.id, session.sessionId))
    .limit(1);

  const elevatedUntil = sessRow?.stepupVerifiedUntil ?? null;
  const remainingMs = elevatedUntil ? elevatedUntil.getTime() - now.getTime() : 0;
  const elevated = remainingMs > 0;

  const [pending] = await db
    .select({ expiresAt: stepupChallenges.expiresAt })
    .from(stepupChallenges)
    .where(
      and(
        eq(stepupChallenges.userId, session.userId),
        eq(stepupChallenges.sessionId, session.sessionId),
        isNull(stepupChallenges.verifiedAt),
        gt(stepupChallenges.expiresAt, now)
      )
    )
    .orderBy(desc(stepupChallenges.createdAt))
    .limit(1);

  return {
    elevated,
    elevatedUntil: elevated && elevatedUntil ? elevatedUntil.toISOString() : null,
    remainingSeconds: elevated ? Math.max(0, Math.ceil(remainingMs / 1000)) : 0,
    pendingChallengeExpiresAt: pending ? pending.expiresAt.toISOString() : null,
  };
}

/**
 * Reusable guard for elevated admin actions (Phase 3 & Phase 6).
 * Throws AuthError(403, "STEPUP_REQUIRED") if the current session does not hold
 * an active Step-Up OTP elevation window.
 */
export async function requireStepUp(
  session: StaffSession,
  actionName: string,
  clientIp?: string
): Promise<void> {
  const status = await getStepUpStatus(session);
  if (status.elevated) return;

  if (clientIp) {
    emitSecurityEvent({
      type: "auth_bypass_attempt",
      severity: "low",
      ip: clientIp,
      userId: session.userId,
      sessionId: session.sessionId,
      matchedRule: `stepup_required:${actionName}`,
    });
  }

  throw new AuthError(
    403,
    "STEPUP_REQUIRED",
    "Step-Up Authentication is required for this elevated action. Request and verify a Step-Up OTP in AEGIS Security."
  );
}
