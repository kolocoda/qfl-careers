import { NextRequest } from "next/server";
import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { getDb, withTransaction, type AppDb } from "@/db/client";
import { passkeyChallenges, sessions, staffPasskeys, users } from "@/db/schema";
import { AuthError, buildSessionCookieOptions, createStaffSession, requireStaffRequest } from "@/lib/auth";
import { CHALLENGE_COOKIE, SETUP_COOKIE, checkStaffOrigin } from "@/lib/passkey-origin";
import { hashPassword, randomToken, sha256, verifyPassword } from "@/lib/crypto";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { buildCsrfCookieOptions, generateCsrfToken } from "@/lib/security/csrf";
import { parseStrictJson } from "@/lib/security/input-guard";
import { validateNewPassword } from "@/lib/security/password-policy";
import { isIpBlocked, recordChainedAuditLog } from "@/services/security-events-service";
import { clearSetup, endAccess, queueStaffNotice, removeAllPasskeys } from "@/services/staff-access";
import { describeDeviceFromUserAgent, sanitizePasskeyTransports } from "@/lib/passkey-label";
import { STEPUP_ELEVATION_WINDOW_MS } from "@/services/stepup-service";
import { scheduleLocalWorkerDrain } from "@/services/worker-service";

export const runtime = "nodejs";

const purpose = z.enum(["login", "register", "stepup"]);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("resume") }).strict(),
  z.object({ action: z.literal("password"), password: z.string().min(1).max(128) }).strict(),
  z.object({ action: z.literal("options"), purpose }).strict(),
  z.object({
    action: z.literal("verify"), purpose,
    credential: z.object({
      id: z.string().min(1).max(2048), rawId: z.string(), type: z.literal("public-key"),
      response: z.record(z.string(), z.unknown()), clientExtensionResults: z.record(z.string(), z.unknown()),
    }).passthrough(),
  }).strict(),
]);
const privateJson = (body: object) => jsonOk(body, 200, { "Cache-Control": "no-store" });
const invalid = () => new AuthError(401, "PASSKEY_FAILED", "Passkey verification failed or expired. Please try again.");
const handle = (id: string) => Buffer.from(sha256("staff:" + id), "hex");
const cookie = (name: string, value: string, expires: Date) =>
  ({ ...buildSessionCookieOptions(expires), name, value, sameSite: "strict" as const });

async function setupUser(db: AppDb, hash: string) {
  const [user] = await db.select().from(users).where(and(
    eq(users.setupTokenHash, hash), gt(users.setupExpiresAt, new Date()), eq(users.isActive, true)
  )).for("update");
  if (!user) throw new AuthError(401, "SETUP_EXPIRED", "Setup expired. Start again or request a new temporary password.");
  return user;
}

export async function POST(req: NextRequest) {
  try {
    const { origin, rpID } = checkStaffOrigin(req);
    const ip = getClientIp(req);
    if ((await isIpBlocked(ip)).blocked) throw new AuthError(403, "IP_BLOCKED", "Access blocked.");
    if (!checkRateLimit("passkey:" + ip, 100, 60_000).allowed) throw new AuthError(429, "RATE_LIMITED", "Wait a minute before trying again.");
    const input = await parseStrictJson(req, schema, { maxBytes: 64 * 1024, skipInjectionScanFields: ["credential", "password"] });
    const db = await getDb();
    const setupHash = sha256(req.cookies.get(SETUP_COOKIE)?.value || "");
    const audit = (who: { id: string; role: string }, action: string) => recordChainedAuditLog({
      actorId: who.id, actorRole: who.role, action, entityType: "user", entityId: who.id,
      ipAddress: ip, userAgent: req.headers.get("user-agent"), metadata: { method: "passkey" },
    });

    if (input.action === "resume") {
      if (!req.cookies.has(SETUP_COOKIE)) return privateJson({ setupRequired: false });
      const user = await setupUser(db, setupHash);
      return privateJson({ setupRequired: true, changePassword: Boolean(user.temporaryPasswordUntil), email: user.email });
    }
    if (input.action === "password") {
      const user = await withTransaction(async tx => {
        const staff = await setupUser(tx, setupHash);
        if (!staff.temporaryPasswordUntil) throw invalid();
        const check = validateNewPassword(input.password, staff.email);
        if (!check.valid || verifyPassword(input.password, staff.passwordHash)) {
          throw new AuthError(422, "WEAK_PASSWORD", check.reason || "Choose a different password.");
        }
        await tx.update(users).set({
          passwordHash: hashPassword(input.password), temporaryPasswordUntil: null, updatedAt: new Date(),
          mfaCodeHash: null, mfaCodeExpiresAt: null,
        }).where(eq(users.id, staff.id));
        await endAccess(tx, staff.id);
        await removeAllPasskeys(tx, staff);
        await queueStaffNotice(tx, staff, "password_changed");
        return staff;
      });
      scheduleLocalWorkerDrain();
      await audit(user, "auth:password_changed");
      return privateJson({ changePassword: false });
    }

    const session = input.purpose === "stepup" ? (await requireStaffRequest(req, {}, "auth:stepup")).session : null;
    const enrolling = input.purpose === "register";
    const binding = enrolling ? setupHash : session?.sessionId ?? null;
    if (input.action === "options") {
      const user = enrolling ? await setupUser(db, setupHash) : null;
      if (user?.temporaryPasswordUntil) throw new AuthError(403, "PASSWORD_REQUIRED", "Set your new password first.");
      const allowed = session
        ? (await db.select({ id: staffPasskeys.id, transports: staffPasskeys.transports }).from(staffPasskeys)
            .where(eq(staffPasskeys.userId, session.userId))).map(k => ({
              id: k.id,
              ...(k.transports.length ? { transports: sanitizePasskeyTransports(k.transports) } : {}),
            }))
        : undefined;
      const options = user
        ? await generateRegistrationOptions({
            rpName: "Quantum Forge Labs Careers", rpID, userID: new Uint8Array(handle(user.id)),
            userName: user.email, userDisplayName: user.name, attestationType: "none",
            authenticatorSelection: { residentKey: "required", userVerification: "required" },
          })
        : await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: allowed });
      const token = randomToken();
      const expiresAt = new Date(Date.now() + 120_000);
      await db.delete(passkeyChallenges).where(lt(passkeyChallenges.expiresAt, new Date()));
      await db.insert(passkeyChallenges).values({
        tokenHash: sha256(token), challenge: options.challenge, purpose: input.purpose, binding, expiresAt,
      });
      const response = privateJson(options);
      response.cookies.set(cookie(CHALLENGE_COOKIE, token, expiresAt));
      return response;
    }

    // Delete before verification. A failed signature or a concurrent replay burns this ceremony.
    const [challenge] = await db.delete(passkeyChallenges).where(eq(
      passkeyChallenges.tokenHash, sha256(req.cookies.get(CHALLENGE_COOKIE)?.value || "")
    )).returning();
    if (!challenge || challenge.expiresAt <= new Date() || challenge.purpose !== input.purpose ||
        challenge.binding !== binding || input.credential.id !== input.credential.rawId) throw invalid();
    const expected = { expectedChallenge: challenge.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true };

    if (enrolling) {
      const result = await verifyRegistrationResponse({
        ...expected, response: input.credential as unknown as RegistrationResponseJSON,
      }).catch(() => { throw invalid(); });
      if (!result.verified) throw invalid();
      const { credential } = result.registrationInfo;
      if (credential.id !== input.credential.id) throw invalid();
      const { user, codes } = await withTransaction(async tx => {
        const user = await setupUser(tx, setupHash);
        if (user.temporaryPasswordUntil) throw invalid();
        const codes = user.role === "admin" ? Array.from({ length: 5 }, () => randomToken(16)) : [];
        const transports = sanitizePasskeyTransports(credential.transports);
        const label = describeDeviceFromUserAgent(req.headers.get("user-agent"));
        await tx.insert(staffPasskeys).values({
          id: credential.id, userId: user.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"),
          counter: credential.counter, label, transports, recoveryHashes: [], lastUsedAt: null,
        });
        await tx.update(users).set({
          ...clearSetup,
          mfaRequired: true,
          ...(user.role === "admin" ? { recoveryHashes: codes.map(c => sha256(c)) } : {}),
          updatedAt: new Date(),
        }).where(eq(users.id, user.id));
        await endAccess(tx, user.id);
        await queueStaffNotice(tx, user, "passkey_registered");
        return { user, codes };
      });
      scheduleLocalWorkerDrain();
      await audit(user, "auth:passkey_registered");
      const response = privateJson({ registered: true, recoveryCodes: codes });
      response.cookies.set(cookie(SETUP_COOKIE, "", new Date(0)));
      return response;
    }

    const [key] = await db.select().from(staffPasskeys).where(eq(staffPasskeys.id, input.credential.id));
    const assertion = input.credential as unknown as AuthenticationResponseJSON;
    if (!key || (session && session.userId !== key.userId) ||
        ((!session || assertion.response.userHandle) && assertion.response.userHandle !== handle(key.userId).toString("base64url"))) throw invalid();
    const result = await verifyAuthenticationResponse({
      ...expected, response: assertion, credential: {
        id: key.id, publicKey: new Uint8Array(Buffer.from(key.publicKey, "base64url")), counter: key.counter,
      },
    }).catch(() => { throw invalid(); });
    if (!result.verified) throw invalid();
    const { user, login } = await withTransaction(async tx => {
      const [user] = await tx.select().from(users).where(eq(users.id, key.userId)).for("update");
      if (!user?.isActive || user.temporaryPasswordUntil) throw invalid();
      const now = new Date();
      const updated = await tx.update(staffPasskeys).set({ counter: result.authenticationInfo.newCounter, lastUsedAt: now })
        .where(and(eq(staffPasskeys.id, key.id), eq(staffPasskeys.userId, user.id),
          eq(staffPasskeys.publicKey, key.publicKey), eq(staffPasskeys.counter, key.counter))).returning();
      if (!updated.length) throw invalid();
      if (session) {
        const rows = await tx.update(sessions).set({ stepupVerifiedUntil: new Date(Date.now() + STEPUP_ELEVATION_WINDOW_MS) })
          .where(and(eq(sessions.id, session.sessionId), eq(sessions.userId, user.id),
            isNull(sessions.revokedAt), gt(sessions.expiresAt, now))).returning();
        if (!rows.length) throw invalid();
        return { user, login: null };
      }
      const login = await createStaffSession(user.id, key.id, { ipAddress: ip, userAgent: req.headers.get("user-agent") }, tx);
      return { user, login };
    });
    await audit(user, session ? "auth:stepup_verified" : "auth:login_success");
    const response = privateJson({ verified: true });
    if (login) {
      response.cookies.set({ ...buildSessionCookieOptions(login.expiresAt), value: login.token });
      response.cookies.set({ ...buildCsrfCookieOptions(), value: generateCsrfToken() });
      response.cookies.set(cookie(SETUP_COOKIE, "", new Date(0)));
    }
    return response;
  } catch (error) {
    return handleApiError(error, req);
  }
}
