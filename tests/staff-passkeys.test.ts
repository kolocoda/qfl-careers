import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import { auditLog, emailMessages, outbox, staffPasskeys, users } from "@/db/schema";
import { processOutboxBatch } from "@/services/worker-service";
import { resolveSessionFromToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { SETUP_COOKIE } from "@/lib/passkey-origin";
import { hashPassword, randomToken, sha256, verifyPassword } from "@/lib/crypto";
import { POST as login } from "@/app/api/v1/pro-admin/auth/login/route";
import { POST as passkey } from "@/app/api/v1/pro-admin/auth/passkey/route";
import { POST as ops } from "@/app/api/v1/pro-admin/ops/route";
import { readCookie, request, testKey } from "./passkey-fixture";

const email = "onboarding@example.invalid";
const owner = { id: "owner", email: "owner@example.invalid", name: "Workspace owner", role: "admin" };
const original = randomToken(16);
const password = randomToken(16);
const setup = (body: object) => login(request(body, "", "auth/login"));
const manage = (body: object, cookie: string) => ops(request(body, cookie, "ops"));
const token = (cookie: string) => cookie.split("=")[1];

async function newAdmin() {
  const key = testKey(owner.id);
  await key.seed();
  const assertion = await key.assertion();
  const cookie = readCookie(await assertion(), SESSION_COOKIE_NAME);
  const invite = { action: "invite_staff", role: "admin", email, name: "New Administrator" };
  expect((await manage(invite, cookie)).status).toBe(403);
  expect((await (await key.assertion(cookie))()).status).toBe(200);
  const result = await manage(invite, cookie);
  expect(result.status).toBe(201);
  expect(result.headers.get("cache-control")).toBe("no-store");
  const data = await result.json();
  return { cookie, userId: data.userId as string, temporary: data.temporaryPassword as string, invitation: data.invitation };
}

describe("Staff setup and recovery", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  beforeEach(async () => {
    process.env.EMAIL_TEST_SINK_ONLY = "true";
    process.env.AUTO_RUN_WORKER = "false";
    process.env.APP_ENV = "development";
    process.env.APP_ORIGIN = "http://localhost:3000";
    process.env.DISABLE_RATE_LIMIT = "true";
    const db = await resetTestDatabase();
    await db.insert(users).values({ ...owner, passwordHash: hashPassword(original) });
  });

  it("restricts setup, rotates the password, verifies the key, then invalidates everything on reset", async () => {
    const { cookie, userId, temporary, invitation } = await newAdmin();
    const db = await getDb();
    expect(invitation.status).toBe("local");
    const [welcome] = await db.select().from(emailMessages).where(eq(emailMessages.templateName, "staff_invite"));
    expect(welcome).toMatchObject({ recipientEmail: email, status: "sent" });
    expect(welcome.textBody).toContain("Administrator");
    expect(welcome.htmlBody).toContain("http://localhost:3000/pro-admin/login");
    expect(welcome.textBody).toContain("create your passkey");
    const [staff] = await db.select().from(users).where(eq(users.id, userId));
    expect(verifyPassword(temporary, staff.passwordHash)).toBe(true);
    expect(staff.temporaryPasswordUntil!.getTime()).toBeGreaterThan(Date.now());
    const credentials = { email, password: temporary };
    expect(await (await setup(credentials)).json()).toMatchObject({ mfaRequired: true });
    const [mail] = await db.select().from(emailMessages).where(and(eq(emailMessages.recipientEmail, email), eq(emailMessages.templateName, "admin_mfa_code")));
    const mfaCode = mail.textBody.match(/\b\d{6}\b/)![0];
    expect((await setup({ ...credentials, mfaCode: "000000" })).status).toBe(401);
    const ticket = await setup({ ...credentials, mfaCode });
    expect(ticket.headers.get("set-cookie")).not.toContain(SESSION_COOKIE_NAME);
    const limited = readCookie(ticket, SETUP_COOKIE);
    expect(await resolveSessionFromToken(token(limited))).toBeNull();
    expect((await setup({ ...credentials, mfaCode })).status).toBe(401);
    expect((await passkey(request({ action: "options", purpose: "register" }, limited))).status).toBe(403);
    expect((await passkey(request({ action: "password", password: temporary }, limited))).status).toBe(422);
    expect((await passkey(request({ action: "password", password }, limited))).status).toBe(200);
    const key = testKey(userId);
    const registration = await key.register(ticket);
    expect(registration.status).toBe(200);
    const { recoveryCodes } = await registration.json();
    expect(recoveryCodes).toHaveLength(5);
    expect((await passkey(request({ action: "resume" }, limited))).status).toBe(401);
    expect((await setup({ email, password })).status).toBe(401);
    expect((await (await key.assertion("", 1))()).status).toBe(401);
    expect((await (await key.assertion("", 5, "https://unrelated.invalid"))()).status).toBe(401);
    const success = await key.assertion();
    const active = readCookie(await success(), SESSION_COOKIE_NAME);
    expect((await success()).status).toBe(401);
    expect((await resolveSessionFromToken(token(active)))?.userId).toBe(userId);
    const reset = { action: "reset_staff", userId, identityVerified: true };
    expect((await manage({ ...reset, userId: owner.id }, cookie)).status).toBe(403);
    expect((await manage(reset, active)).status).toBe(403);
    const resetResponse = await manage(reset, cookie);
    expect(resetResponse.status).toBe(200);
    const replacement = (await resetResponse.json()).temporaryPassword;
    expect(replacement).not.toBe(temporary);
    await processOutboxBatch();
    expect(await resolveSessionFromToken(token(active))).toBeNull();
    expect((await (await key.assertion())()).status).toBe(401);
    expect((await setup({ email, password, recoveryCode: recoveryCodes[0] })).status).toBe(401);
    expect(await (await setup({ email, password: replacement })).json()).toMatchObject({ mfaRequired: true });
    const records = JSON.stringify([await db.select().from(auditLog), await db.select().from(emailMessages)]);
    for (const secret of [temporary, replacement, ...recoveryCodes]) expect(records).not.toContain(secret);
  });

  it("retries a rejected welcome email with the same Resend key without duplicating the admin", async () => {
    const send = vi.fn()
      .mockResolvedValueOnce(new Response("Sender not verified", { status: 403 }))
      .mockResolvedValueOnce(Response.json({ id: "test-message-id" }));
    vi.stubGlobal("fetch", send);
    vi.stubEnv("EMAIL_TEST_SINK_ONLY", "false");
    vi.stubEnv("RESEND_API_KEY", "fictional-test-key");
    const db = await getDb();
    const { invitation, temporary } = await newAdmin();
    expect(invitation.status).toBe("retrying");
    expect(send).toHaveBeenCalledTimes(1);
    const [url, payload] = send.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(payload.body).to).toEqual([email]);
    expect(payload.body).toContain(temporary);
    const [job] = await db.select().from(outbox).where(eq(outbox.topic, "send_email"));
    expect(job.status).toBe("failed");
    await db.update(outbox).set({ dueAt: new Date(0) }).where(eq(outbox.id, job.id));
    expect((await processOutboxBatch()).completed).toBe(1);
    expect((await processOutboxBatch()).processed).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1].headers["Idempotency-Key"]).toBe(payload.headers["Idempotency-Key"]);
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(1);
    expect(await db.select().from(emailMessages).where(eq(emailMessages.recipientEmail, email)))
      .toMatchObject([{ status: "sent", providerMessageId: "test-message-id" }]);
  });

  it("allows emergency recovery with a single-use offline code and password, then replaces the key", async () => {
    const ticket = await setup({ email: owner.email, password: original });
    const key = testKey(owner.id);
    const { recoveryCodes } = await (await key.register(ticket)).json();
    const live = readCookie(await (await key.assertion())(), SESSION_COOKIE_NAME);
    const proof = { email: owner.email, password: original, recoveryCode: recoveryCodes[0] };
    const recovery = await setup(proof);
    expect(await recovery.json()).toMatchObject({ changePassword: true });
    expect(await resolveSessionFromToken(token(live))).toBeNull();
    expect((await setup(proof)).status).toBe(401);
    const limited = readCookie(recovery, SETUP_COOKIE);
    expect((await passkey(request({ action: "password", password }, limited))).status).toBe(200);
    expect((await (await key.assertion())()).status).toBe(401);
    const newKey = testKey(owner.id);
    expect((await newKey.register(recovery)).status).toBe(200);
    expect((await (await newKey.assertion())()).status).toBe(200);
    const db = await getDb();
    const [entry] = await db.select().from(staffPasskeys);
    const [updatedOwner] = await db.select({ recoveryHashes: users.recoveryHashes }).from(users).where(eq(users.id, owner.id));
    expect(entry.id).toBe(newKey.id);
    expect(updatedOwner.recoveryHashes).not.toContain(sha256(recoveryCodes[0]));
    expect(updatedOwner.recoveryHashes).toHaveLength(5);
  });

  it("expires restricted setup and rejects replayed enrolment cookies on newer requests", async () => {
    const first = await setup({ email: owner.email, password: original });
    const second = await setup({ email: owner.email, password: original });
    const options = { action: "options", purpose: "register" };
    expect((await passkey(request(options, readCookie(first, SETUP_COOKIE)))).status).toBe(401);
    const db = await getDb();
    await db.update(users).set({ setupExpiresAt: new Date(0) }).where(eq(users.id, owner.id));
    expect((await passkey(request(options, readCookie(second, SETUP_COOKIE)))).status).toBe(401);
  });

  it("denies expired temporary credentials, disabled users and cross-origin requests", async () => {
    const { cookie, userId, temporary } = await newAdmin();
    const db = await getDb();
    await db.update(users).set({ temporaryPasswordUntil: new Date(0) }).where(eq(users.id, userId));
    expect((await setup({ email, password: temporary })).status).toBe(401);
    const ticket = await setup({ email: owner.email, password: original });
    expect(ticket.status).toBe(401);
    await db.update(users).set({ isActive: false }).where(eq(users.id, owner.id));
    expect(await resolveSessionFromToken(token(cookie))).toBeNull();
    const crossSite = request({ action: "options", purpose: "login" });
    crossSite.headers.set("origin", "https://wrong.invalid");
    expect((await passkey(crossSite)).status).toBe(403);
  });
});
