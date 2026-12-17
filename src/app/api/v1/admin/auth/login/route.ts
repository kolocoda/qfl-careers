import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { emailMessages, users } from "@/db/schema";
import { buildSessionCookieOptions, createStaffSession } from "@/lib/auth";
import { newId, normaliseEmail, sha256, timingSafeEqualStr, verifyPassword } from "@/lib/crypto";
import { dispatchEmailMessage } from "@/lib/email";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { buildCsrfCookieOptions, generateCsrfToken } from "@/lib/security/csrf";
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
    password: z.string().min(6).max(128),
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

    const parsed = await parseStrictJson(req, loginSchema, { skipInjectionScanFields: ["password"] });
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
    const passwordOk = user
      ? verifyPassword(parsed.password, user.passwordHash)
      : verifyPassword(parsed.password, "scrypt$00000000000000000000000000000000$00".repeat(1));

    if (!user || !user.isActive || !passwordOk) {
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

    // Enforce real MFA challenge whenever user.mfaRequired is true (Fixes C-04!)
    if (user.mfaRequired) {
      if (!parsed.mfaCode) {
        const mfaCode = String(crypto.randomInt(100000, 1000000));
        const mfaHash = sha256(`mfa:${user.id}:${mfaCode}`);
        const expiresAt = new Date(now.getTime() + MFA_CODE_TTL_MS);

        await db
          .update(users)
          .set({ mfaCodeHash: mfaHash, mfaCodeExpiresAt: expiresAt, updatedAt: now })
          .where(eq(users.id, user.id));

        const mailId = newId("mail");
        await db.insert(emailMessages).values({
          id: mailId,
          deliveryKey: `mfa:${user.id}:${now.getTime()}`,
          recipientEmail: user.email,
          recipientName: user.name,
          templateName: "admin_mfa_code",
          templateVersion: "1.0",
          subject: "QFL Careers Admin Sign-In Verification Code",
          htmlBody: `<p>Your one-time sign-in verification code is <strong>${mfaCode}</strong>. Valid for 5 minutes.</p>`,
          textBody: `Your QFL Careers sign-in verification code is: ${mfaCode}\nValid for 5 minutes.`,
          variables: {},
          status: "queued",
        });
        await dispatchEmailMessage(mailId).catch(() => {});

        return jsonOk(
          {
            mfaRequired: true,
            message: "A 6-digit verification code has been sent to your registered admin email.",
          },
          200
        );
      }

      const expectedHash = user.mfaCodeHash || "";
      const candidateHash = sha256(`mfa:${user.id}:${parsed.mfaCode}`);
      const mfaValid =
        Boolean(expectedHash) &&
        Boolean(user.mfaCodeExpiresAt && user.mfaCodeExpiresAt > now) &&
        timingSafeEqualStr(candidateHash, expectedHash);

      if (!mfaValid) {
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

      // Consume single-use MFA code
      await db
        .update(users)
        .set({ mfaCodeHash: null, mfaCodeExpiresAt: null, updatedAt: now })
        .where(eq(users.id, user.id));
    }

    const { token, sessionId, expiresAt } = await createStaffSession(user.id, true, {
      ipAddress: ip,
      userAgent: ua,
    });

    await recordChainedAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "auth:login_success",
      entityType: "user",
      entityId: user.id,
      metadata: { sessionId, mfaUsed: Boolean(user.mfaRequired) },
      ipAddress: ip,
      userAgent: ua,
    });

    const csrfToken = generateCsrfToken();
    const res = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          canPublish: user.role === "admin" || user.canPublish,
          canDecide: user.role === "admin" || user.canDecide,
          canExport: user.role === "admin" || user.canExport,
          canViewAegis: user.role === "admin" || user.canViewAegis,
        },
      },
      { status: 200 }
    );
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt), value: token });
    res.cookies.set({ ...buildCsrfCookieOptions(), value: csrfToken });
    return res;
  } catch (err) {
    return handleApiError(err, req);
  }
}
