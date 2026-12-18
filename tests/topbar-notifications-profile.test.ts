import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import {
  applicants,
  applications,
  outbox,
  postingVersions,
  postings,
  requisitionAssignments,
  requisitions,
  roleProfiles,
  securityIncidents,
  sessions,
  staffPasskeys,
  users,
} from "@/db/schema";
import { createStaffSession, resolveSessionFromToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { hashPassword, newId, randomToken, sha256 } from "@/lib/crypto";
import { CHALLENGE_COOKIE } from "@/lib/passkey-origin";
import { evaluateSecurityPosture, invalidateAegisTopbarCache } from "@/services/aegis-service";
import { GET as topbarStatusGet } from "@/app/api/v1/pro-admin/topbar-status/route";
import { POST as refreshPost } from "@/app/api/v1/pro-admin/auth/refresh/route";
import { GET as notificationsGet, POST as notificationsPost } from "@/app/api/v1/pro-admin/notifications/route";
import { GET as profileGet, PATCH as profilePatch } from "@/app/api/v1/pro-admin/profile/route";
import { POST as passkeysAddPost } from "@/app/api/v1/pro-admin/profile/passkeys/route";
import {
  DELETE as passkeyDelete,
  PATCH as passkeyRenamePatch,
} from "@/app/api/v1/pro-admin/profile/passkeys/[id]/route";
import { readCookie, testKey } from "./passkey-fixture";

const ORIGIN = "http://localhost:3000";
const shaBytes = (v: string | Buffer) => createHash("sha256").update(v).digest();

function makeReq(path: string, method = "GET", cookie = "", body?: object, customOrigin = ORIGIN) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers: {
      origin: customOrigin,
      cookie,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function buildSecondPasskeyCredential(
  userId: string,
  challenge: string
) {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x!, "base64url")],
      [-3, Buffer.from(jwk.y!, "base64url")],
    ])
  );
  const raw = randomBytes(32);
  const id = raw.toString("base64url");
  const rpHash = shaBytes("localhost");
  const client = Buffer.from(JSON.stringify({ type: "webauthn.create", origin: ORIGIN, challenge }));
  const authData = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.alloc(20), Buffer.from([0, raw.length]), raw, cose]);
  const attestation = isoCBOR.encode(
    new Map<string, string | Uint8Array | Map<never, never>>([
      ["fmt", "none"],
      ["attStmt", new Map<never, never>()],
      ["authData", authData],
    ])
  );
  return {
    id,
    rawId: id,
    type: "public-key" as const,
    clientExtensionResults: {},
    response: {
      clientDataJSON: client.toString("base64url"),
      attestationObject: Buffer.from(attestation).toString("base64url"),
      transports: ["hybrid", "internal"],
    },
  };
}

describe("Top-Bar Countdown, Notifications Center, AEGIS Status & Profile Multi-Passkey", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    invalidateAegisTopbarCache();
  });

  afterEach(async () => {
    invalidateAegisTopbarCache();
    await resetTestDatabase();
  });

  it("defaults token expiry to 1 hour, counts down without auto-extending, resets to ~60m on explicit refresh, and omits AEGIS for recruiters", async () => {
    const db = await getDb();
    const adminId = newId("usr");
    const recId = newId("usr");
    const pkAdmin = newId("pk");
    const pkRec = newId("pk");

    await db.insert(users).values([
      {
        id: adminId,
        email: "admin-tb@qfl.invalid",
        name: "Admin Topbar",
        role: "admin",
        passwordHash: hashPassword("TestPass123!"),
        allRequisitionsAccess: true,
        notificationsReadBefore: new Date(Date.now() - 86_400_000),
      },
      {
        id: recId,
        email: "rec-tb@qfl.invalid",
        name: "Recruiter Topbar",
        role: "recruiter",
        passwordHash: hashPassword("TestPass123!"),
        allRequisitionsAccess: false,
        notificationsReadBefore: new Date(Date.now() - 86_400_000),
      },
    ]);
    await db.insert(staffPasskeys).values([
      { id: pkAdmin, userId: adminId, publicKey: "pk1", counter: 0, recoveryHashes: [] },
      { id: pkRec, userId: recId, publicKey: "pk2", counter: 0, recoveryHashes: [] },
    ]);

    const adminSess = await createStaffSession(adminId, pkAdmin);
    const recSess = await createStaffSession(recId, pkRec);

    // Newly minted session defaults to ~60m token expiry
    const initialRemaining = adminSess.expiresAt.getTime() - Date.now();
    expect(initialRemaining).toBeGreaterThan(59 * 60_000);
    expect(initialRemaining).toBeLessThanOrEqual(60 * 60_000);

    // Simulate token nearing expiry (8 minutes left) and old lastActiveAt
    const nearExpiry = new Date(Date.now() + 8 * 60_000);
    const oldActive = new Date(Date.now() - 10 * 60_000);
    await db
      .update(sessions)
      .set({ expiresAt: nearExpiry, lastActiveAt: oldActive })
      .where(eq(sessions.id, adminSess.sessionId));

    // Normal request (resolveSessionFromToken) MUST NOT extend expiresAt
    const resolved = await resolveSessionFromToken(adminSess.token);
    expect(resolved).not.toBeNull();
    const [afterResolveRow] = await db.select().from(sessions).where(eq(sessions.id, adminSess.sessionId));
    expect(Math.abs(afterResolveRow.expiresAt.getTime() - nearExpiry.getTime())).toBeLessThan(1000);

    // Passive poll by admin returns AEGIS status and remaining time ~8m
    const adminRes = await topbarStatusGet(
      makeReq("/api/v1/pro-admin/topbar-status", "GET", `${SESSION_COOKIE_NAME}=${adminSess.token}`)
    );
    expect(adminRes.status).toBe(200);
    const adminJson = await adminRes.json();
    expect(adminJson.aegis?.status).toBe("Secure");
    expect(adminJson.session.boundedBy).toBe("idle");
    expect(adminJson.session.remainingMs).toBeLessThanOrEqual(9 * 60_000);

    // Recruiter gets NO aegis payload
    const recRes = await topbarStatusGet(
      makeReq("/api/v1/pro-admin/topbar-status", "GET", `${SESSION_COOKIE_NAME}=${recSess.token}`)
    );
    expect(recRes.status).toBe(200);
    const recJson = await recRes.json();
    expect(recJson.aegis).toBeUndefined();

    // Cross-origin refresh rejected with 403
    const badOriginRes = await refreshPost(
      makeReq("/api/v1/pro-admin/auth/refresh", "POST", `${SESSION_COOKIE_NAME}=${adminSess.token}`, {}, "https://evil.invalid")
    );
    expect(badOriginRes.status).toBe(403);

    // Valid explicit refresh resets expiresAt back to ~60 minutes and updates session cookie without rotating tokenHash
    const beforeTokenHash = afterResolveRow.tokenHash;
    const refreshRes = await refreshPost(
      makeReq("/api/v1/pro-admin/auth/refresh", "POST", `${SESSION_COOKIE_NAME}=${adminSess.token}`)
    );
    expect(refreshRes.status).toBe(200);
    const refreshJson = await refreshRes.json();
    expect(refreshJson.session.remainingMs).toBeGreaterThan(59 * 60_000);
    expect(refreshJson.session.remainingMs).toBeLessThanOrEqual(60 * 60_000);
    expect(refreshRes.headers.get("set-cookie")).toContain(`${SESSION_COOKIE_NAME}=`);

    const [afterRefreshRow] = await db.select().from(sessions).where(eq(sessions.id, adminSess.sessionId));
    expect(afterRefreshRow.tokenHash).toBe(beforeTokenHash);
    expect(afterRefreshRow.expiresAt.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);

    // Unrefreshed expired session logs user out (401 on topbar-status and refresh)
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.id, recSess.sessionId));
    const expiredStatusRes = await topbarStatusGet(
      makeReq("/api/v1/pro-admin/topbar-status", "GET", `${SESSION_COOKIE_NAME}=${recSess.token}`)
    );
    expect(expiredStatusRes.status).toBe(401);
    const expiredRefreshRes = await refreshPost(
      makeReq("/api/v1/pro-admin/auth/refresh", "POST", `${SESSION_COOKIE_NAME}=${recSess.token}`)
    );
    expect(expiredRefreshRes.status).toBe(401);
  });

  it("enforces fail-closed RBAC scoping, NDPA deletion exclusion, and read state on derived notifications", async () => {
    const db = await getDb();
    const adminId = newId("usr");
    const scopedRecId = newId("usr");
    const unassignedRecId = newId("usr");
    const pastWatermark = new Date(Date.now() - 2 * 24 * 60 * 60_000);

    await db.insert(users).values([
      {
        id: adminId,
        email: "admin-n@qfl.invalid",
        name: "Admin Notif",
        role: "admin",
        passwordHash: hashPassword("TestPass123!"),
        allRequisitionsAccess: true,
        notificationsReadBefore: pastWatermark,
      },
      {
        id: scopedRecId,
        email: "rec-scoped@qfl.invalid",
        name: "Scoped Recruiter",
        role: "recruiter",
        passwordHash: hashPassword("TestPass123!"),
        allRequisitionsAccess: false,
        notificationsReadBefore: pastWatermark,
      },
      {
        id: unassignedRecId,
        email: "rec-empty@qfl.invalid",
        name: "Unassigned Recruiter",
        role: "recruiter",
        passwordHash: hashPassword("TestPass123!"),
        allRequisitionsAccess: false,
        notificationsReadBefore: pastWatermark,
      },
    ]);

    const pkA = newId("pk");
    const pkS = newId("pk");
    const pkU = newId("pk");
    await db.insert(staffPasskeys).values([
      { id: pkA, userId: adminId, publicKey: "pka", counter: 0, recoveryHashes: [] },
      { id: pkS, userId: scopedRecId, publicKey: "pks", counter: 0, recoveryHashes: [] },
      { id: pkU, userId: unassignedRecId, publicKey: "pku", counter: 0, recoveryHashes: [] },
    ]);

    const prof1 = newId("prof");
    const prof2 = newId("prof");
    await db.insert(roleProfiles).values([
      {
        id: prof1,
        sourceId: "QFL-TEST-1",
        batch: 1,
        batchLabel: "B1",
        sourcePages: "1-2",
        classification: "employment",
        title: "Battery Plant Engineer",
        department: "Factory Operations",
        productLine: "LED Lighting",
        reportsTo: "Head of Ops",
        engagement: "Direct employment",
        structuredJd: {
          overview: "Test",
          responsibilities: [],
          requiredQualifications: [],
          preferredExperience: [],
          evidencePrompt: "Test",
          performanceMeasures: [],
          compensationText: "Competitive",
          salaryCurrency: "NGN",
          salaryPeriod: "monthly",
          salaryBasis: "gross",
          salaryNegotiable: false,
          salaryProvisional: false,
          relocationPolicy: "Enugu",
        },
        contentHash: "h1",
      },
      {
        id: prof2,
        sourceId: "QFL-TEST-2",
        batch: 1,
        batchLabel: "B1",
        sourcePages: "3-4",
        classification: "employment",
        title: "Telecom Sales Lead",
        department: "Sales",
        productLine: "Telecom Equipment",
        reportsTo: "CEO",
        engagement: "Direct employment",
        structuredJd: {
          overview: "Test",
          responsibilities: [],
          requiredQualifications: [],
          preferredExperience: [],
          evidencePrompt: "Test",
          performanceMeasures: [],
          compensationText: "Competitive",
          salaryCurrency: "NGN",
          salaryPeriod: "monthly",
          salaryBasis: "gross",
          salaryNegotiable: false,
          salaryProvisional: false,
          relocationPolicy: "Enugu",
        },
        contentHash: "h2",
      },
    ]);

    const req1 = newId("req");
    const req2 = newId("req");
    await db.insert(requisitions).values([
      {
        id: req1,
        profileId: prof1,
        reference: "REQ-TEST-1",
        title: "Battery Plant Engineer",
        department: "Ops",
        productLine: "LED Lighting",
        location: "Enugu",
        workPattern: "On-site",
        engagement: "Direct employment",
        classification: "employment",
        cycle: "2026-Q4",
        status: "open",
      },
      {
        id: req2,
        profileId: prof2,
        reference: "REQ-TEST-2",
        title: "Telecom Sales Lead",
        department: "Sales",
        productLine: "Telecom Equipment",
        location: "Enugu",
        workPattern: "On-site",
        engagement: "Direct employment",
        classification: "employment",
        cycle: "2026-Q4",
        status: "open",
      },
    ]);

    const post1 = newId("post");
    const post2 = newId("post");
    const pv1 = newId("pv");
    const pv2 = newId("pv");
    await db.insert(postings).values([
      { id: post1, profileId: prof1, requisitionId: req1, intakeType: "application", slug: "slug-1", state: "open" },
      { id: post2, profileId: prof2, requisitionId: req2, intakeType: "application", slug: "slug-2", state: "open" },
    ]);
    await db.insert(postingVersions).values([
      {
        id: pv1,
        postingId: post1,
        versionNumber: 1,
        publicContent: {
          title: "Battery Plant Engineer",
          department: "Ops",
          productLine: "LED",
          location: "Enugu",
          workPattern: "On-site",
          workArrangement: "on_site",
          reportsTo: "Head",
          engagement: "Direct",
          classification: "employment",
          overview: "Test",
          responsibilities: [],
          requiredQualifications: [],
          preferredExperience: [],
          evidencePrompt: "Test",
          performanceMeasures: [],
          compensationDisplay: { currency: "NGN", period: "monthly", basis: "gross", negotiable: false, provisional: false, summaryText: "N/A", variableCompNotes: [], relocationPolicy: "Enugu" },
        },
      },
      {
        id: pv2,
        postingId: post2,
        versionNumber: 1,
        publicContent: {
          title: "Telecom Sales Lead",
          department: "Sales",
          productLine: "Telecom",
          location: "Enugu",
          workPattern: "On-site",
          workArrangement: "on_site",
          reportsTo: "CEO",
          engagement: "Direct",
          classification: "employment",
          overview: "Test",
          responsibilities: [],
          requiredQualifications: [],
          preferredExperience: [],
          evidencePrompt: "Test",
          performanceMeasures: [],
          compensationDisplay: { currency: "NGN", period: "monthly", basis: "gross", negotiable: false, provisional: false, summaryText: "N/A", variableCompNotes: [], relocationPolicy: "Enugu" },
        },
      },
    ]);

    const cand1 = newId("cand");
    const cand2 = newId("cand");
    await db.insert(applicants).values([
      { id: cand1, normalisedEmail: "c1@example.invalid", displayName: "Ada Applicant", phone: "+2348000000001", city: "Enugu", country: "NG" },
      { id: cand2, normalisedEmail: "c2@example.invalid", displayName: "Bola Applicant", phone: "+2348000000002", city: "Lagos", country: "NG" },
    ]);

    const app1 = newId("app");
    const app2 = newId("app");
    const appDeleted = newId("app");
    await db.insert(applications).values([
      {
        id: app1,
        applicantId: cand1,
        postingId: post1,
        postingVersionId: pv1,
        requisitionId: req1,
        cycle: "2026-Q4",
        intakeType: "application",
        receiptRef: "QFL-APP-001",
        contactSnapshot: { fullName: "Ada Applicant", email: "c1@example.invalid", phone: "+2348000000001", country: "NG", city: "Enugu" },
        availability: { startDate: "2027-01-15", canWorkOnSiteEnugu: "yes" },
        shortNote: "Built factory lines",
        noticeVersion: "2026-v1",
        noticeAcceptedAt: new Date(),
      },
      {
        id: app2,
        applicantId: cand2,
        postingId: post2,
        postingVersionId: pv2,
        requisitionId: req2,
        cycle: "2026-Q4",
        intakeType: "application",
        receiptRef: "QFL-APP-002",
        contactSnapshot: { fullName: "Bola Applicant", email: "c2@example.invalid", phone: "+2348000000002", country: "NG", city: "Lagos" },
        availability: { startDate: "2027-01-15", canWorkOnSiteEnugu: "yes" },
        shortNote: "Telecom sales",
        noticeVersion: "2026-v1",
        noticeAcceptedAt: new Date(),
      },
      {
        id: appDeleted,
        applicantId: cand1,
        postingId: post1,
        postingVersionId: pv1,
        requisitionId: req1,
        cycle: "2026-Q4",
        intakeType: "application",
        receiptRef: "QFL-APP-DEL",
        contactSnapshot: { fullName: "Erased Person", email: "deleted@example.invalid", phone: "+2340", country: "NG", city: "Enugu" },
        availability: { startDate: "2027-01-15", canWorkOnSiteEnugu: "yes" },
        shortNote: "Deleted",
        noticeVersion: "2026-v1",
        noticeAcceptedAt: new Date(),
        deletedAt: new Date(),
      },
    ]);

    // Assign scopedRecId ONLY to req1
    await db.insert(requisitionAssignments).values({
      id: newId("assign"),
      userId: scopedRecId,
      requisitionId: req1,
      canViewCv: true,
    });

    // Seed dead-letter outbox job (must never expose lastError) and critical security incident
    await db.insert(outbox).values({
      id: newId("obx"),
      operationKey: "eval:secret-op",
      topic: "evaluate_application",
      payload: { applicationId: app1 },
      status: "dead_letter",
      lastError: "SECRET_UPSTREAM_API_KEY_ERROR",
    });
    await db.insert(securityIncidents).values({
      id: newId("inc"),
      reference: "INC-2026-12-9001",
      type: "sql_injection",
      severity: "critical",
      status: "open",
      sourceIp: "203.0.113.44",
      targetMethod: "POST",
      targetPath: "/api/v1/applications",
    });

    const adminSess = await createStaffSession(adminId, pkA);
    const scopedSess = await createStaffSession(scopedRecId, pkS);
    const emptySess = await createStaffSession(unassignedRecId, pkU);

    // 1. Unassigned recruiter sees 0 applicants & 0 security incidents (fail closed)
    const emptyRes = await notificationsGet(
      makeReq("/api/v1/pro-admin/notifications", "GET", `${SESSION_COOKIE_NAME}=${emptySess.token}`)
    );
    expect(emptyRes.status).toBe(200);
    const emptyJson = await emptyRes.json();
    expect(emptyJson.availableCategories).not.toContain("security");
    expect(emptyJson.items.some((i: { category: string }) => i.category === "applicant")).toBe(false);
    expect(emptyJson.items.some((i: { category: string }) => i.category === "security")).toBe(false);

    // 2. Scoped recruiter sees ONLY Ada Applicant (not Bola, not Erased Person), no security incidents, and no outbox secret error
    const scopedRes = await notificationsGet(
      makeReq("/api/v1/pro-admin/notifications", "GET", `${SESSION_COOKIE_NAME}=${scopedSess.token}`)
    );
    expect(scopedRes.status).toBe(200);
    const scopedJson = await scopedRes.json();
    const titles = scopedJson.items.map((i: { title: string }) => i.title).join(" | ");
    expect(titles).toContain("Ada Applicant");
    expect(titles).not.toContain("Bola Applicant");
    expect(titles).not.toContain("Erased Person");
    expect(JSON.stringify(scopedJson)).not.toContain("SECRET_UPSTREAM_API_KEY_ERROR");
    expect(scopedJson.items.some((i: { category: string }) => i.category === "security")).toBe(false);

    // 3. Admin sees both applicants + pipeline job + security incident, and mark_read / mark_all_read work
    const adminRes = await notificationsGet(
      makeReq("/api/v1/pro-admin/notifications", "GET", `${SESSION_COOKIE_NAME}=${adminSess.token}`)
    );
    const adminJson = await adminRes.json();
    expect(adminJson.availableCategories).toEqual(["applicant", "job", "security"]);
    expect(adminJson.unreadCount).toBe(4);

    const markOneRes = await notificationsPost(
      makeReq("/api/v1/pro-admin/notifications", "POST", `${SESSION_COOKIE_NAME}=${adminSess.token}`, {
        action: "mark_read",
        keys: [`app:${app1}`],
      })
    );
    expect(markOneRes.status).toBe(200);
    expect((await markOneRes.json()).unreadCount).toBe(3);

    const markAllRes = await notificationsPost(
      makeReq("/api/v1/pro-admin/notifications", "POST", `${SESSION_COOKIE_NAME}=${adminSess.token}`, {
        action: "mark_all_read",
      })
    );
    expect(markAllRes.status).toBe(200);
    expect((await markAllRes.json()).unreadCount).toBe(0);
  });

  it("supports Profile display-name update, multi-passkey enrollment/step-up/revocation guards, and accurate posture counts", async () => {
    const db = await getDb();
    const adminId = newId("usr");
    const recoverySecret = randomToken(16);
    await db.insert(users).values({
      id: adminId,
      email: "profile-admin@qfl.invalid",
      name: "Initial Admin",
      role: "admin",
      passwordHash: hashPassword("TestPass123!"),
      allRequisitionsAccess: true,
      recoveryHashes: [sha256(recoverySecret)],
    });

    const primaryKey = testKey(adminId);
    await primaryKey.seed();
    const session = await createStaffSession(adminId, primaryKey.id);
    const sessionCookie = `${SESSION_COOKIE_NAME}=${session.token}`;

    // Strict validation blocks mass assignment on PATCH /profile
    const badPatch = await profilePatch(
      makeReq("/api/v1/pro-admin/profile", "PATCH", sessionCookie, {
        name: "Hacker",
        role: "recruiter",
      })
    );
    expect(badPatch.status).toBe(400);

    // Valid name update works
    const okPatch = await profilePatch(
      makeReq("/api/v1/pro-admin/profile", "PATCH", sessionCookie, { name: "Abafor Chima" })
    );
    expect(okPatch.status).toBe(200);
    expect((await okPatch.json()).name).toBe("Abafor Chima");

    // Cannot revoke the only remaining passkey even after Step-Up
    const stepupAssertion = await primaryKey.assertion(sessionCookie);
    expect((await stepupAssertion()).status).toBe(200);

    const lastKeyDel = await passkeyDelete(
      makeReq(`/api/v1/pro-admin/profile/passkeys/${encodeURIComponent(primaryKey.id)}`, "DELETE", sessionCookie),
      { params: Promise.resolve({ id: primaryKey.id }) }
    );
    expect(lastKeyDel.status).toBe(409);
    expect((await lastKeyDel.json()).error.code).toBe("LAST_PASSKEY_PROTECTED");

    // Enroll a secondary passkey on Profile
    const optsRes = await passkeysAddPost(
      makeReq("/api/v1/pro-admin/profile/passkeys", "POST", sessionCookie, { action: "options" })
    );
    expect(optsRes.status).toBe(200);
    const optsJson = await optsRes.json();
    expect(optsJson.excludeCredentials).toHaveLength(1);
    expect(optsJson.excludeCredentials[0].id).toBe(primaryKey.id);

    const challengeCookie = readCookie(optsRes, CHALLENGE_COOKIE);
    const secondCred = buildSecondPasskeyCredential(adminId, optsJson.challenge);
    const addVerifyRes = await passkeysAddPost(
      makeReq("/api/v1/pro-admin/profile/passkeys", "POST", `${sessionCookie}; ${challengeCookie}`, {
        action: "verify",
        label: "Backup Hardware Key",
        credential: secondCred,
      })
    );
    expect(addVerifyRes.status).toBe(200);
    const addJson = await addVerifyRes.json();
    expect(addJson.passkey.label).toBe("Backup Hardware Key");

    // Recovery codes on users remain intact after adding secondary passkey
    const profRes = await profileGet(makeReq("/api/v1/pro-admin/profile", "GET", sessionCookie));
    expect(profRes.status).toBe(200);
    const profJson = await profRes.json();
    expect(profJson.passkeys).toHaveLength(2);
    expect(profJson.user.recoveryCodesRemaining).toBe(1);

    // AEGIS Security Posture still counts 1/1 active administrators (not 2/2)
    const posture = await evaluateSecurityPosture();
    const mfaCheck = posture.checks.find((c) => c.id === "mfa_coverage");
    expect(mfaCheck?.detail).toContain("1/1 active administrators");

    // Rename secondary passkey
    const renameRes = await passkeyRenamePatch(
      makeReq(
        `/api/v1/pro-admin/profile/passkeys/${encodeURIComponent(secondCred.id)}`,
        "PATCH",
        sessionCookie,
        { label: "Office YubiKey 5C" }
      ),
      { params: Promise.resolve({ id: secondCred.id }) }
    );
    expect(renameRes.status).toBe(200);
    expect((await renameRes.json()).passkey.label).toBe("Office YubiKey 5C");

    // Still cannot revoke the passkey currently backing the active session
    const currentKeyDel = await passkeyDelete(
      makeReq(`/api/v1/pro-admin/profile/passkeys/${encodeURIComponent(primaryKey.id)}`, "DELETE", sessionCookie),
      { params: Promise.resolve({ id: primaryKey.id }) }
    );
    expect(currentKeyDel.status).toBe(409);
    expect((await currentKeyDel.json()).error.code).toBe("CURRENT_SESSION_PASSKEY");

    // Revoking the secondary passkey succeeds and revokes sessions bound to it while leaving users.recoveryHashes intact
    const secondarySession = await createStaffSession(adminId, secondCred.id);
    const delSecondary = await passkeyDelete(
      makeReq(`/api/v1/pro-admin/profile/passkeys/${encodeURIComponent(secondCred.id)}`, "DELETE", sessionCookie),
      { params: Promise.resolve({ id: secondCred.id }) }
    );
    expect(delSecondary.status).toBe(200);

    const [revokedSecondarySess] = await db
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.id, secondarySession.sessionId));
    expect(revokedSecondarySess.revokedAt).not.toBeNull();

    const [ownerRow] = await db
      .select({ recoveryHashes: users.recoveryHashes })
      .from(users)
      .where(eq(users.id, adminId));
    expect(ownerRow.recoveryHashes).toHaveLength(1);
  });
});
