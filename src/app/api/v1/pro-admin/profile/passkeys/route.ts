import { NextRequest } from "next/server";
import { eq, lt } from "drizzle-orm";
import { z } from "zod";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { getDb, withTransaction } from "@/db/client";
import { passkeyChallenges, staffPasskeys, users } from "@/db/schema";
import { AuthError, buildSessionCookieOptions, requireStaffRequest } from "@/lib/auth";
import { randomToken, sha256 } from "@/lib/crypto";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { describeDeviceFromUserAgent, sanitizePasskeyTransports } from "@/lib/passkey-label";
import { CHALLENGE_COOKIE, checkStaffOrigin } from "@/lib/passkey-origin";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { parseStrictJson } from "@/lib/security/input-guard";
import { recordChainedAuditLog } from "@/services/security-events-service";
import { queueStaffNotice } from "@/services/staff-access";
import { requireStepUp } from "@/services/stepup-service";
import { scheduleLocalWorkerDrain } from "@/services/worker-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PASSKEYS_PER_USER = 10;

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("options") }).strict(),
  z
    .object({
      action: z.literal("verify"),
      label: z.string().trim().min(1).max(64).optional(),
      credential: z
        .object({
          id: z.string().min(1).max(2048),
          rawId: z.string(),
          type: z.literal("public-key"),
          response: z.record(z.string(), z.unknown()),
          clientExtensionResults: z.record(z.string(), z.unknown()),
        })
        .passthrough(),
    })
    .strict(),
]);

const handle = (id: string) => Buffer.from(sha256("staff:" + id), "hex");

export async function POST(req: NextRequest) {
  try {
    const { origin, rpID } = checkStaffOrigin(req);
    const ip = getClientIp(req);
    const { session } = await requireStaffRequest(req, {}, "profile:passkeys:add");
    await requireStepUp(session, "profile:passkeys:add", ip);

    const rl = await checkRateLimitAsync(`passkey_add:${session.userId}`, 20, 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
      userId: session.userId,
    });
    if (!rl.allowed) {
      throw new AuthError(429, "RATE_LIMITED", "Too many passkey enrollment attempts. Wait a minute.");
    }

    const input = await parseStrictJson(req, schema, {
      maxBytes: 64 * 1024,
      skipInjectionScanFields: ["credential"],
    });
    const db = await getDb();

    if (input.action === "options") {
      const existing = await db
        .select({ id: staffPasskeys.id, transports: staffPasskeys.transports })
        .from(staffPasskeys)
        .where(eq(staffPasskeys.userId, session.userId));

      if (existing.length >= MAX_PASSKEYS_PER_USER) {
        throw new AuthError(409, "PASSKEY_LIMIT_REACHED", `You can enroll up to ${MAX_PASSKEYS_PER_USER} passkeys.`);
      }

      const options = await generateRegistrationOptions({
        rpName: "Quantum Forge Labs Careers",
        rpID,
        userID: new Uint8Array(handle(session.userId)),
        userName: session.email,
        userDisplayName: session.name,
        attestationType: "none",
        excludeCredentials: existing.map((k) => ({
          id: k.id,
          ...(k.transports.length ? { transports: sanitizePasskeyTransports(k.transports) } : {}),
        })),
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });

      const token = randomToken();
      const expiresAt = new Date(Date.now() + 120_000);
      await db.delete(passkeyChallenges).where(lt(passkeyChallenges.expiresAt, new Date()));
      await db.insert(passkeyChallenges).values({
        tokenHash: sha256(token),
        challenge: options.challenge,
        purpose: "add_passkey",
        binding: session.sessionId,
        expiresAt,
      });

      const res = jsonOk(options, 200, { "Cache-Control": "no-store" });
      res.cookies.set({
        ...buildSessionCookieOptions(expiresAt),
        name: CHALLENGE_COOKIE,
        value: token,
        sameSite: "strict",
      });
      return res;
    }

    const [challenge] = await db
      .delete(passkeyChallenges)
      .where(eq(passkeyChallenges.tokenHash, sha256(req.cookies.get(CHALLENGE_COOKIE)?.value || "")))
      .returning();

    if (
      !challenge ||
      challenge.expiresAt <= new Date() ||
      challenge.purpose !== "add_passkey" ||
      challenge.binding !== session.sessionId ||
      input.credential.id !== input.credential.rawId
    ) {
      throw new AuthError(401, "PASSKEY_FAILED", "Passkey registration challenge expired or invalid. Try again.");
    }

    const verification = await verifyRegistrationResponse({
      expectedChallenge: challenge.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      response: input.credential as unknown as RegistrationResponseJSON,
    }).catch(() => {
      throw new AuthError(401, "PASSKEY_FAILED", "Passkey verification failed. Try again.");
    });

    if (!verification.verified || verification.registrationInfo.credential.id !== input.credential.id) {
      throw new AuthError(401, "PASSKEY_FAILED", "Passkey verification failed. Try again.");
    }

    const cred = verification.registrationInfo.credential;
    const label = input.label?.trim() || describeDeviceFromUserAgent(req.headers.get("user-agent"));
    const transports = sanitizePasskeyTransports(cred.transports);
    const createdAt = new Date();

    await withTransaction(async (tx) => {
      const [user] = await tx
        .select({ id: users.id, email: users.email, name: users.name, role: users.role, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, session.userId))
        .for("update");
      if (!user?.isActive) {
        throw new AuthError(401, "UNAUTHORIZED", "Account unavailable.");
      }

      const existing = await tx
        .select({ id: staffPasskeys.id })
        .from(staffPasskeys)
        .where(eq(staffPasskeys.userId, session.userId));
      if (existing.length >= MAX_PASSKEYS_PER_USER) {
        throw new AuthError(409, "PASSKEY_LIMIT_REACHED", `You can enroll up to ${MAX_PASSKEYS_PER_USER} passkeys.`);
      }
      if (existing.some((e) => e.id === cred.id)) {
        throw new AuthError(409, "PASSKEY_EXISTS", "This passkey is already registered.");
      }

      await tx.insert(staffPasskeys).values({
        id: cred.id,
        userId: session.userId,
        publicKey: Buffer.from(cred.publicKey).toString("base64url"),
        counter: cred.counter,
        label,
        transports,
        recoveryHashes: [],
        lastUsedAt: null,
        createdAt,
      });
      await queueStaffNotice(tx, user, "passkey_registered");
    });

    scheduleLocalWorkerDrain();
    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "auth:passkey_added",
      entityType: "staff_passkey",
      entityId: cred.id,
      metadata: { label },
      ipAddress: ip,
      userAgent: req.headers.get("user-agent"),
    });

    return jsonOk(
      {
        passkey: {
          id: cred.id,
          label,
          transports,
          createdAt: createdAt.toISOString(),
          lastUsedAt: null,
          isCurrentSessionKey: false,
        },
      },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch (err) {
    return handleApiError(err, req);
  }
}
