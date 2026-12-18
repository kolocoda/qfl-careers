import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { getDb, normalizePostgresConnectionUrl, resetTestDatabase } from "@/db/client";
import { auditLog, blockedIps, emailMessages, staffPasskeys, users } from "@/db/schema";
import { createStaffSession, SESSION_COOKIE_NAME } from "@/lib/auth";
import { hashPassword, newId } from "@/lib/crypto";
import { getClientIp } from "@/lib/http";
import { verifyCsrfProtection } from "@/lib/security/csrf";
import {
  createConversation,
  listConversations,
  updateConversationMeta,
} from "@/services/intelligence-service";
import { refreshIpPolicyCaches } from "@/services/security-events-service";
import { POST as transitionPost } from "@/app/api/v1/pro-admin/jobs/[id]/transition/route";
import { POST as rubricsPost } from "@/app/api/v1/pro-admin/jobs/[id]/rubrics/route";
import { POST as questionsPost } from "@/app/api/v1/pro-admin/jobs/[id]/questions/route";
import { GET as opsGet } from "@/app/api/v1/pro-admin/ops/route";
import { GET as pipelineLogsGet } from "@/app/api/v1/pro-admin/pipeline/logs/route";
import { POST as refPost } from "@/app/api/v1/references/[token]/route";
import { POST as webhookPost } from "@/app/api/v1/webhooks/email/route";

describe("Security Audit Hardening Regression Suite (F1–F10)", () => {
  it("F1: ignores spoofed CF-Connecting-IP on Vercel and trusts edge-authoritative x-vercel-forwarded-for", () => {
    const prevVercel = process.env.VERCEL;
    const prevCf = process.env.TRUST_CLOUDFLARE;
    try {
      process.env.VERCEL = "1";
      delete process.env.TRUST_CLOUDFLARE;

      const req = new NextRequest("https://qfl-careers.vercel.app/api/v1/applications", {
        method: "POST",
        headers: {
          "cf-connecting-ip": "203.0.113.10", // attacker trying to spoof an allowlisted office IP
          "x-vercel-forwarded-for": "198.51.100.42", // real edge IP set by Vercel
          "x-forwarded-for": "10.0.0.1, 198.51.100.42",
        },
      });
      expect(getClientIp(req)).toBe("198.51.100.42");
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevCf === undefined) delete process.env.TRUST_CLOUDFLARE;
      else process.env.TRUST_CLOUDFLARE = prevCf;
    }
  });

  it("F5: blocks dummy Authorization: Bearer header from bypassing CSRF when a staff session cookie is present", () => {
    const req = new NextRequest("https://qfl-careers.vercel.app/api/v1/pro-admin/ops", {
      method: "POST",
      headers: {
        origin: "https://evil.example.com",
        authorization: "Bearer dummy-bypass-attempt",
        cookie: `${SESSION_COOKIE_NAME}=fake-session-token`,
      },
    });
    const res = verifyCsrfProtection(req);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("origin_mismatch");
  });

  it("F3: eliminates pre-auth posting-ID existence oracle (returns 401 before DB lookup)", async () => {
    await resetTestDatabase();

    const makeReq = (url: string) =>
      new NextRequest(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "publish" }),
      });

    const r1 = await transitionPost(makeReq("http://localhost:3000/api/v1/pro-admin/jobs/missing-id/transition"), {
      params: Promise.resolve({ id: "missing-id" }),
    });
    expect(r1.status).toBe(401);

    const r2 = await rubricsPost(makeReq("http://localhost:3000/api/v1/pro-admin/jobs/missing-id/rubrics"), {
      params: Promise.resolve({ id: "missing-id" }),
    });
    expect(r2.status).toBe(401);

    const r3 = await questionsPost(makeReq("http://localhost:3000/api/v1/pro-admin/jobs/missing-id/questions"), {
      params: Promise.resolve({ id: "missing-id" }),
    });
    expect(r3.status).toBe(401);
  });

  it("F2 & F7: scopes recruiter communications/audit logs and segments AI chat histories per admin", async () => {
    await resetTestDatabase();
    const db = await getDb();

    const admin1Id = newId("usr");
    const admin2Id = newId("usr");
    const recruiterId = newId("usr");
    const pk1 = newId("pk");
    const pk2 = newId("pk");
    const pk3 = newId("pk");

    await db.insert(users).values([
      {
        id: admin1Id,
        email: "admin1@quantumforgelabs.com",
        name: "Admin One",
        role: "admin",
        passwordHash: hashPassword("StrongPass!2026A"),
        allRequisitionsAccess: true,
        canUseIntelligence: true,
      },
      {
        id: admin2Id,
        email: "admin2@quantumforgelabs.com",
        name: "Admin Two",
        role: "admin",
        passwordHash: hashPassword("StrongPass!2026B"),
        allRequisitionsAccess: true,
        canUseIntelligence: true,
      },
      {
        id: recruiterId,
        email: "recruiter@quantumforgelabs.com",
        name: "Scoped Recruiter",
        role: "recruiter",
        passwordHash: hashPassword("StrongPass!2026C"),
        allRequisitionsAccess: false,
        canUseIntelligence: true,
      },
    ]);
    await db.insert(staffPasskeys).values([
      { id: pk1, userId: admin1Id, publicKey: "pk1", counter: 0, recoveryHashes: [] },
      { id: pk2, userId: admin2Id, publicKey: "pk2", counter: 0, recoveryHashes: [] },
      { id: pk3, userId: recruiterId, publicKey: "pk3", counter: 0, recoveryHashes: [] },
    ]);

    // Seed an admin security email (applicationId = null) and an admin audit log row
    await db.insert(emailMessages).values({
      id: newId("mail"),
      deliveryKey: "staff-secret-notice-1",
      applicationId: null,
      recipientEmail: "admin1@quantumforgelabs.com",
      recipientName: "Admin One",
      templateName: "admin_mfa_code",
      templateVersion: "v1",
      subject: "Your Admin Verification Code",
      htmlBody: "<p>Code: 123456</p>",
      textBody: "Code: 123456",
      status: "sent",
    });
    await db.insert(auditLog).values({
      id: newId("aud"),
      actorId: admin1Id,
      actorRole: "admin",
      action: "staff:reset_access",
      entityType: "user",
      entityId: admin2Id,
      metadata: { sensitive: true },
    });

    const recSess = await createStaffSession(recruiterId, pk3);

    // Scoped recruiter must NOT see admin security emails in communications
    const commRes = await opsGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/ops?section=communications", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${recSess.token}` },
      })
    );
    expect(commRes.status).toBe(200);
    const commBody = await commRes.json();
    expect(commBody.messages).toHaveLength(0);

    // Scoped recruiter must NOT see Admin One's audit logs in pipeline/logs
    const logsRes = await pipelineLogsGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/pipeline/logs?tab=audit", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${recSess.token}` },
      })
    );
    expect(logsRes.status).toBe(200);
    const logsBody = await logsRes.json();
    expect(logsBody.items.some((x: { actorId: string | null }) => x.actorId === admin1Id)).toBe(false);

    // F7: Per-admin AI chat segmentation
    const admin1Session = {
      sessionId: "s1",
      userId: admin1Id,
      email: "admin1@quantumforgelabs.com",
      name: "Admin One",
      role: "admin" as const,
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
      canUseIntelligence: true,
      canViewAllIntelligence: true,
      mfaVerified: true,
    };
    const admin2Session = {
      ...admin1Session,
      sessionId: "s2",
      userId: admin2Id,
      email: "admin2@quantumforgelabs.com",
      name: "Admin Two",
    };

    const conv = await createConversation(admin1Session, "luna");
    const admin2DefaultList = await listConversations(admin2Session);
    expect(admin2DefaultList.map((c) => c.id)).not.toContain(conv.id);

    // Admin Two must NOT be able to rename or delete Admin One's chat
    await expect(
      updateConversationMeta(conv.id, admin2Session, { title: "Hijacked" })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("F6, F8 & F9: enforces IP blocklist + strict JSON validation on public reference & email webhook routes", async () => {
    await resetTestDatabase();
    const db = await getDb();

    const blockedIp = "198.51.100.200";
    await db.insert(blockedIps).values({
      id: newId("blk"),
      ipOrCidr: blockedIp,
      reason: "Test block",
      createdBy: "test",
      status: "active",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await refreshIpPolicyCaches(true);

    // Blocked IP rejected on public reference route
    const blockedRefRes = await refPost(
      new NextRequest("http://localhost:3000/api/v1/references/tok123", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": blockedIp },
        body: JSON.stringify({ declined: true }),
      }),
      { params: Promise.resolve({ token: "tok123" }) }
    );
    expect(blockedRefRes.status).toBe(403);

    // Prototype pollution key rejected by parseStrictJson on public reference route
    const protoRefRes = await refPost(
      new NextRequest("http://localhost:3000/api/v1/references/tok123", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.5" },
        body: '{"declined":true,"__proto__":{"polluted":true}}',
      }),
      { params: Promise.resolve({ token: "tok123" }) }
    );
    expect(protoRefRes.status).toBe(400);

    // Email webhook rejects invalid HMAC with 401 and oversized body with 413
    const badSigRes = await webhookPost(
      new NextRequest("http://localhost:3000/api/v1/webhooks/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.6",
          "x-qfl-webhook-signature": "invalid-sig",
        },
        body: JSON.stringify({ providerEventId: "e1", providerMessageId: "m1", eventType: "delivered" }),
      })
    );
    expect(badSigRes.status).toBe(401);

    const bigWebhookRes = await webhookPost(
      new NextRequest("http://localhost:3000/api/v1/webhooks/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-real-ip": "198.51.100.7",
        },
        body: "x".repeat(70 * 1024),
      })
    );
    expect(bigWebhookRes.status).toBe(413);
  });

  it("normalizes remote Postgres sslmode aliases to verify-full while preserving local and explicit libpq modes", () => {
    for (const mode of ["require", "prefer", "verify-ca"]) {
      const normalized = normalizePostgresConnectionUrl(
        `postgresql://user:pass@ep-demo.aws.neon.tech/neondb?sslmode=${mode}&channel_binding=require`
      );
      expect(normalized.isLocalNoSsl).toBe(false);
      expect(new URL(normalized.connectionString).searchParams.get("sslmode")).toBe("verify-full");
      expect(new URL(normalized.connectionString).searchParams.get("channel_binding")).toBe("require");
    }

    const noMode = normalizePostgresConnectionUrl("postgresql://user:pass@ep-demo.aws.neon.tech/neondb");
    expect(noMode.isLocalNoSsl).toBe(false);
    expect(new URL(noMode.connectionString).searchParams.get("sslmode")).toBe("verify-full");

    const libpqCompat = normalizePostgresConnectionUrl(
      "postgresql://user:pass@ep-demo.aws.neon.tech/neondb?uselibpqcompat=true&sslmode=require"
    );
    expect(libpqCompat.isLocalNoSsl).toBe(false);
    expect(new URL(libpqCompat.connectionString).searchParams.get("sslmode")).toBe("require");

    const local = normalizePostgresConnectionUrl("postgresql://postgres:postgres@localhost:5432/qfl");
    expect(local.isLocalNoSsl).toBe(true);
    expect(new URL(local.connectionString).searchParams.get("sslmode")).toBeNull();
  });
});
