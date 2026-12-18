import crypto from "crypto";
import { NextRequest } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, withTransaction } from "@/db/client";
import { emailMessages, staffPasskeys, users } from "@/db/schema";
import { assertSameOriginIfBrowser, AuthError, buildSessionCookieOptions } from "@/lib/auth";
import { newId, normaliseEmail, randomToken, sha256, timingSafeEqualStr, verifyPassword } from "@/lib/crypto";
import { dispatchEmailMessage, renderEmailTemplate } from "@/lib/email";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { clearSetup, endAccess, queueStaffNotice } from "@/services/staff-access";
import { scheduleLocalWorkerDrain } from "@/services/worker-service";
import { SETUP_COOKIE, checkStaffOrigin } from "@/lib/passkey-origin";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  emitSecurityEvent,
  isIpBlocked,
  recordChainedAuditLog,
} from "@/services/security-events-service";

export const runtime = "nodejs";

const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
const MFA_CODE_TTL_MS = 5 * 60 * 1000;

// Track distinct emails failed per IP over 5-min window to detect credential stuffing / spraying
const ipSprayTracker = new Map<string, { emails: Set<string>; resetAt: number }>();

const loginSchema = z
  .object({
    email: z.string().email().max(200),
    password: z.string().min(6).max(128).optional(),
    recoveryCode: z.string().regex(/^[a-f0-9]{32}$/).optional(),
    mfaCode: z.string().regex(/^\d{6}$/).optional(),
  })
  .strict();

function trackIpSpray(ip: string, email: string): number {
  const now = Date.now();
  const entry = ipSprayTracker.get(ip);
  if (!entry || entry.resetAt <= now) {
    ipSprayTracker.set(ip, { emails: new Set([email]), resetAt: now + 5 * 60 * 1000 });
    return 1;
  }
  entry.emails.add(email);
  return entry.emails.size;
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    assertSameOriginIfBrowser(req);
    checkStaffOrigin(req);
    const block = await isIpBlocked(ip);
    if (block.blocked) {
      return jsonOk(
        { error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } },
        403
      );
    }

    // Per-IP global login rate limit (stops spraying across many accounts)
    const ipRl = checkRateLimit(`login_ip:${ip}`, 25, 5 * 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!ipRl.allowed) {
      emitSecurityEvent({
        type: "brute_force",
        severity: "high",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "login_ip_rate_limit",
      });
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Please wait a few minutes." } },
        429,
        { "Retry-After": String(ipRl.retryAfterSeconds) }
      );
    }

    const parsed = await parseStrictJson(req, loginSchema, { skipInjectionScanFields: ["password", "recoveryCode", "mfaCode"] });
    const email = normaliseEmail(parsed.email);

    // Per-account rate limit (stops distributed stuffing against one account)
    const acctRl = checkRateLimit(`login_acct:${email}`, 10, 5 * 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!acctRl.allowed) {
      emitSecurityEvent({
        type: "brute_force",
        severity: "high",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "login_account_rate_limit",
        payloadExcerpt: `account=${email.slice(0, 4)}***`,
      });
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Please wait a few minutes." } },
        429,
        { "Retry-After": String(acctRl.retryAfterSeconds) }
      );
    }

    const db = await getDb();
    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = rows[0];
    const now = new Date();

    // Temporary account lockout check (returns generic message to avoid user enumeration)
    if (user?.lockedUntil && user.lockedUntil > now) {
      emitSecurityEvent({
        type: "brute_force",
        severity: "medium",
        ip,
        userId: user.id,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "account_locked_retry",
      });
      return jsonOk(
        { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } },
        401
      );
    }

    // Constant-time password check (run dummy verify when user doesn't exist to equalise timing)
    const passwordOk = verifyPassword(parsed.password || "", user?.passwordHash ?? "scrypt$00000000000000000000000000000000$00");
    const [key] = user
      ? await db.select({ id: staffPasskeys.id }).from(staffPasskeys).where(eq(staffPasskeys.userId, user.id)).limit(1)
      : [];
    const recoveryHash = parsed.recoveryCode && sha256(parsed.recoveryCode);
    const recovering = Boolean(user?.role === "admin" && recoveryHash && user.recoveryHashes.includes(recoveryHash));
    const usable = !user?.temporaryPasswordUntil || user.temporaryPasswordUntil > now;
    // An enrolled account cannot use its password alone to start a new enrolment.
    if (!user?.isActive || (!recovering && (key || !usable || !passwordOk))) {
      const distinctEmails = trackIpSpray(ip, email);
      let nextFailCount = 1;
      if (user) {
        nextFailCount = (user.failedLoginCount || 0) + 1;
        const lockedUntil =
          nextFailCount >= LOCKOUT_THRESHOLD ? new Date(now.getTime() + LOCKOUT_DURATION_MS) : null;
        await db
          .update(users)
          .set({
            failedLoginCount: nextFailCount,
            lockedUntil,
            updatedAt: now,
          })
          .where(eq(users.id, user.id));
      }

      await recordChainedAuditLog({
        actorId: user?.id ?? null,
        actorRole: user?.role ?? "anonymous",
        action: "auth:login_failed",
        entityType: "user",
        entityId: user?.id ?? "unknown",
        metadata: {
          reason: !user ? "unknown_user" : !user.isActive ? "disabled" : "bad_password",
          consecutiveFailures: nextFailCount,
        },
        ipAddress: ip,
        userAgent: ua,
      });

      const isSpray = distinctEmails >= 3;
      const isBrute = nextFailCount >= LOCKOUT_THRESHOLD;
      emitSecurityEvent({
        type: isSpray || isBrute ? "brute_force" : "failed_login",
        severity: isSpray ? "critical" : isBrute ? "high" : "low",
        ip,
        userId: user?.id ?? null,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: isSpray
          ? "credential_stuffing_multi_account"
          : isBrute
            ? "account_lockout_triggered"
            : "invalid_credentials",
        payloadExcerpt: `failures=${nextFailCount} distinct_accounts=${distinctEmails}`,
      });

      // Progressive delay (capped cleanly in non-test environments)
      if (process.env.NODE_ENV !== "test") {
        await new Promise((r) => setTimeout(r, Math.min(1500, nextFailCount * 200)));
      }

      return jsonOk(
        { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } },
        401
      );
    }

    const needsCode = recovering ? !passwordOk : user.mfaRequired || Boolean(user.temporaryPasswordUntil);
    const purpose = recovering ? "recover" : "setup";
    if (needsCode) {
      if (!parsed.mfaCode) {
        const mfaCode = String(crypto.randomInt(100000, 1000000));
        const mfaHash = sha256(`${purpose}:${user.id}:${mfaCode}`);
        const expiresAt = new Date(now.getTime() + MFA_CODE_TTL_MS);

        await db
          .update(users)
          .set({ mfaCodeHash: mfaHash, mfaCodeExpiresAt: expiresAt, updatedAt: now })
          .where(and(eq(users.id, user.id), eq(users.passwordHash, user.passwordHash)));

        const mailId = newId("mail");
        await db.insert(emailMessages).values({
          id: mailId,
          deliveryKey: `${purpose}:${user.id}:${now.getTime()}`,
          recipientEmail: user.email,
          recipientName: user.name,
          ...renderEmailTemplate("admin_mfa_code", { code: mfaCode }),
          status: "queued",
        });
        const sent = await dispatchEmailMessage(mailId).catch(() => null);
        if (sent?.status !== "sent") {
          throw new AuthError(503, "EMAIL_UNAVAILABLE", "We couldn’t send your verification code. Contact your administrator.");
        }

        return jsonOk(
          {
            mfaRequired: true,
            message: "A 6-digit verification code has been sent to your work email.",
          },
          200
        );
      }

      const expectedHash = user.mfaCodeHash || "";
      const candidateHash = sha256(`${purpose}:${user.id}:${parsed.mfaCode}`);
      const mfaValid =
        Boolean(expectedHash) &&
        Boolean(user.mfaCodeExpiresAt && user.mfaCodeExpiresAt > now) &&
        timingSafeEqualStr(candidateHash, expectedHash);

      if (!mfaValid) {
        if (expectedHash) {
          // Bound guesses across server instances, including simultaneous requests.
          await db.update(users).set({
            failedLoginCount: sql`${users.failedLoginCount} + 1`,
            lockedUntil: sql`CASE WHEN ${users.failedLoginCount} + 1 >= ${LOCKOUT_THRESHOLD} THEN NOW() + INTERVAL '15 minutes' ELSE ${users.lockedUntil} END`,
            mfaCodeHash: sql`CASE WHEN ${users.failedLoginCount} + 1 >= ${LOCKOUT_THRESHOLD} THEN NULL ELSE ${users.mfaCodeHash} END`,
          }).where(and(eq(users.id, user.id), eq(users.mfaCodeHash, expectedHash)));
        }
        emitSecurityEvent({
          type: "invalid_token",
          severity: "high",
          ip,
          userId: user.id,
          method: "POST",
          path: req.nextUrl.pathname,
          userAgent: ua,
          matchedRule: "mfa_code_invalid",
        });
        return jsonOk(
          { error: { code: "INVALID_MFA_CODE", message: "Invalid or expired verification code." } },
          401
        );
      }
    }

    const ticket = randomToken();
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    const changePassword = recovering || Boolean(user.temporaryPasswordUntil);
    await withTransaction(async tx => {
      const [current] = await tx.select().from(users).where(eq(users.id, user.id)).for("update");
      const [activeKey] = await tx.select({ id: staffPasskeys.id }).from(staffPasskeys).where(eq(staffPasskeys.userId, user.id)).limit(1);
      if (!current?.isActive || (current.lockedUntil && current.lockedUntil > new Date()) || current.passwordHash !== user.passwordHash ||
          (needsCode && (current.mfaCodeHash !== user.mfaCodeHash || !current.mfaCodeExpiresAt || current.mfaCodeExpiresAt <= new Date())) ||
          (recovering ? !recoveryHash || current.role !== "admin" || !current.recoveryHashes.includes(recoveryHash)
            : activeKey || (current.temporaryPasswordUntil && current.temporaryPasswordUntil <= new Date()))) {
        throw new AuthError(401, "SETUP_EXPIRED", "Please start account setup again.");
      }
      if (recovering) {
        await endAccess(tx, current.id);
        await queueStaffNotice(tx, current, "staff_recovery");
      }
      await tx.update(users).set({
        ...clearSetup, setupTokenHash: sha256(ticket), setupExpiresAt: expiresAt,
        ...(recovering && recoveryHash
          ? { recoveryHashes: current.recoveryHashes.filter(h => h !== recoveryHash) }
          : {}),
        // An expired timestamp blocks replay until the owner sets a permanent password.
        temporaryPasswordUntil: changePassword ? new Date(0) : null,
        failedLoginCount: 0, lockedUntil: null, updatedAt: new Date(),
      }).where(eq(users.id, current.id));
    });
    if (recovering) scheduleLocalWorkerDrain();
    await recordChainedAuditLog({
      actorId: user.id, actorRole: user.role, action: recovering ? "auth:recovery_started" : "auth:setup_started",
      entityType: "user", entityId: user.id, metadata: { changePassword }, ipAddress: ip, userAgent: ua,
    });
    const res = jsonOk({ setupRequired: true, changePassword }, 200, { "Cache-Control": "no-store" });
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt), name: SETUP_COOKIE, value: ticket, sameSite: "strict" });
    return res;
  } catch (err) {
    return handleApiError(err, req);
  }
}
