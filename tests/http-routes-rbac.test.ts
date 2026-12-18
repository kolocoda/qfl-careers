import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import { applications, roleProfiles, rubricVersions, users } from "@/db/schema";
import { hashPassword } from "@/lib/crypto";
import { importCatalogueProfiles } from "@/services/catalogue-service";
import {
  approveRequisitionGates,
  createRequisitionAndPostingFromProfile,
  getPublicPostingBySlug,
  saveAndApproveRubric,
  transitionPostingState,
} from "@/services/jobs-service";
import {
  createSubmissionAttempt,
  submitApplicationOrInterest,
  uploadAttemptDocument,
} from "@/services/intake-service";
import { processOutboxBatch } from "@/services/worker-service";
import { buildMinimalPdfBuffer } from "@/lib/pdf-factory";
import { testKey } from "./passkey-fixture";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { POST as loginPost } from "@/app/api/v1/pro-admin/auth/login/route";
import { POST as logoutPost } from "@/app/api/v1/pro-admin/auth/logout/route";
import { GET as publicJobsGet } from "@/app/api/v1/jobs/route";
import { GET as opsGet, POST as opsPost } from "@/app/api/v1/pro-admin/ops/route";
import { GET as adminAppsGet } from "@/app/api/v1/pro-admin/applications/route";
import { GET as appDetailGet, POST as appDetailPost } from "@/app/api/v1/pro-admin/applications/[id]/route";
import { GET as privacyGet, POST as privacyPost } from "@/app/api/v1/privacy-requests/route";

function extractSessionCookie(res: Response): string {
  const sc = res.headers.get("set-cookie") || "";
  const match = sc.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
  if (!match) throw new Error(`Missing ${SESSION_COOKIE_NAME} cookie in Set-Cookie: ${sc}`);
  return `${SESSION_COOKIE_NAME}=${match[1]}`;
}

describe("HTTP Route Handlers, Auth, CSRF & Token Redaction Integration", () => {
  beforeEach(async () => {
    process.env.AUTO_RUN_WORKER = "false";
    process.env.DISABLE_RATE_LIMIT = "true";
    process.env.APP_ENV = "development";
    process.env.APP_ORIGIN = "http://localhost:3000";
    await resetTestDatabase();

    const db = await getDb();
    await db.insert(users).values([
      {
        id: "usr_http_admin",
        email: "admin@qfl.test",
        name: "HTTP Admin",
        role: "admin",
        passwordHash: hashPassword("AdminPass2026!"),
        canPublish: true,
        canDecide: true,
        canExport: true,
        canViewCv: true,
        canApproveRubric: true,
        allRequisitionsAccess: true,
        isActive: true,
      },
      {
        id: "usr_http_rev",
        email: "reviewer@qfl.test",
        name: "HTTP Reviewer",
        role: "reviewer",
        passwordHash: hashPassword("ReviewPass2026!"),
        canPublish: false,
        canDecide: false,
        canExport: false,
        canViewCv: false,
        canApproveRubric: false,
        allRequisitionsAccess: false,
        isActive: true,
      },
    ]);
    await importCatalogueProfiles({ actorId: "usr_http_admin", actorRole: "admin" });
  });

  it("enforces login cookies, CSRF Sec-Fetch-Site blocking, RBAC 403 on ops sections, and token masking", async () => {
    // 1. Login as Admin & Reviewer
    const adminLoginRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: "admin@qfl.test", password: "AdminPass2026!" }),
      })
    );
    expect(adminLoginRes.status).toBe(200);
    expect(adminLoginRes.headers.get("set-cookie")).not.toContain(SESSION_COOKIE_NAME);
    const adminKey = testKey("usr_http_admin");
    expect((await adminKey.register(adminLoginRes)).status).toBe(200);
    const adminCookie = extractSessionCookie(await (await adminKey.assertion())());

    const revLoginRes = await loginPost(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: "reviewer@qfl.test", password: "ReviewPass2026!" }),
      })
    );
    expect(revLoginRes.status).toBe(200);
    const revKey = testKey("usr_http_rev");
    expect((await revKey.register(revLoginRes)).status).toBe(200);
    const revCookie = extractSessionCookie(await (await revKey.assertion())());

    // 2. Unauthenticated admin request -> 401
    const unauth = await adminAppsGet(new NextRequest("http://localhost:3000/api/v1/pro-admin/applications"));
    expect(unauth.status).toBe(401);

    // 3. Cross-site CSRF mutation blocked (403) via Sec-Fetch-Site: cross-site
    const csrfLogout = await logoutPost(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/auth/logout", {
        method: "POST",
        headers: { cookie: adminCookie, "sec-fetch-site": "cross-site" },
      })
    );
    expect(csrfLogout.status).toBe(403);

    // 4. Reviewer denied (403) on settings, communications, and pipeline ops endpoints
    for (const sec of ["settings", "communications", "pipeline"]) {
      const r = await opsGet(
        new NextRequest(`http://localhost:3000/api/v1/pro-admin/ops?section=${sec}`, {
          headers: { cookie: revCookie },
        })
      );
      expect(r.status).toBe(403);
    }

    // 5. Publish role, submit application, send reference & privacy request, verify token redaction & email preview
    const db = await getDb();
    const [prof] = await db.select().from(roleProfiles).where(eq(roleProfiles.sourceId, "QFL-010")).limit(1);
    const adminSession = {
      sessionId: "s1",
      userId: "usr_http_admin",
      email: "admin@qfl.test",
      name: "HTTP Admin",
      role: "admin" as const,
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
      mfaVerified: true,
    };
    const created = await createRequisitionAndPostingFromProfile({
      profileId: prof.id,
      slug: "http-sales-lead",
      actor: adminSession,
    });
    await approveRequisitionGates({
      requisitionId: created.requisitionId!,
      gates: ["content", "funding", "pay"],
      budgetApprovalRef: "BUD-HTTP",
      actor: adminSession,
    });
    const [rub] = await db
      .select()
      .from(rubricVersions)
      .where(eq(rubricVersions.requisitionId, created.requisitionId!))
      .limit(1);
    await saveAndApproveRubric({
      requisitionId: created.requisitionId!,
      mustHaves: rub.mustHaves,
      criteria: rub.criteria,
      approve: true,
      actor: adminSession,
    });
    await transitionPostingState({ postingId: created.postingId, action: "publish", actor: adminSession });

    // Public jobs API returns 1 open role
    const pubJobsRes = await publicJobsGet(new NextRequest("http://localhost:3000/api/v1/jobs"));
    expect(pubJobsRes.status).toBe(200);
    const pubJobsJson = await pubJobsRes.json();
    expect(pubJobsJson.items).toHaveLength(1);

    const detail = (await getPublicPostingBySlug("http-sales-lead"))!;
    const att = await createSubmissionAttempt({
      postingId: created.postingId,
      postingVersionId: created.postingVersionId,
    });
    const doc = await uploadAttemptDocument({
      attemptId: att.attemptId,
      attemptToken: att.attemptToken,
      buffer: buildMinimalPdfBuffer(["Senior telecom hardware sales lead with 9 years B2B experience."]),
      filename: "cv.pdf",
      declaredMime: "application/pdf",
    });
    await submitApplicationOrInterest({
      expectedIntakeType: "application",
      postingId: created.postingId,
      postingVersionId: created.postingVersionId,
      attemptId: att.attemptId,
      attemptToken: att.attemptToken,
      idempotencyKey: "idem_http_1",
      documentId: doc.documentId,
      fullName: "Chidi HTTP",
      email: "chidi@example.com",
      phone: "+2348011122233",
      city: "Enugu",
      country: "Nigeria",
      availability: { startDate: "Now", canWorkOnSiteEnugu: "yes" },
      shortNote: "Testing full HTTP route integration including email preview and token masking.",
      answers: { [detail.questions[0].id]: "Led telecom operator hardware rollouts." },
      noticeVersion: "2026-12-15-v1",
      noticeAcknowledged: true,
    });
    await processOutboxBatch(20);
    await processOutboxBatch(20);

    const [app] = await db.select().from(applications);

    // Admin detail GET + email preview POST
    const detRes = await appDetailGet(
      new NextRequest(`http://localhost:3000/api/v1/pro-admin/applications/${app.id}`, {
        headers: { cookie: adminCookie },
      }),
      { params: Promise.resolve({ id: app.id }) }
    );
    expect(detRes.status).toBe(200);
    const detJson = await detRes.json();
    expect(detJson.answers[0].answerValue).toContain("telecom operator");

    const previewRes = await appDetailPost(
      new NextRequest(`http://localhost:3000/api/v1/pro-admin/applications/${app.id}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://localhost:3000" },
        body: JSON.stringify({
          action: "email",
          templateName: "shortlist_update",
          customMessage: "We are pleased to advance your application.",
          confirmSend: false,
        }),
      }),
      { params: Promise.resolve({ id: app.id }) }
    );
    expect(previewRes.status).toBe(200);
    const previewJson = await previewRes.json();
    expect(previewJson.subject).toBeTruthy();
    expect(previewJson.textBody).toContain("advance your application");

    // Request a reference -> communications log MUST redact raw /reference/<token>
    const refRes = await appDetailPost(
      new NextRequest(`http://localhost:3000/api/v1/pro-admin/applications/${app.id}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://localhost:3000" },
        body: JSON.stringify({
          action: "request_reference",
          refereeName: "Engr. Ada",
          refereeRelationship: "VP Sales",
          refereeEmail: "ada@partner.test",
          candidatePermissionConfirmed: true,
        }),
      }),
      { params: Promise.resolve({ id: app.id }) }
    );
    expect(refRes.status).toBe(202);
    const refJson = await refRes.json();
    const rawRefToken: string = refJson.token;
    expect(rawRefToken).toBeTruthy();

    const commsRes = await opsGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/ops?section=communications", {
        headers: { cookie: adminCookie },
      })
    );
    expect(commsRes.status).toBe(200);
    const commsText = JSON.stringify(await commsRes.json());
    expect(commsText).not.toContain(rawRefToken);
    expect(commsText).toContain("[REDACTED_TOKEN]");

    // 6. System settings validation & primitive persistence
    const setBudgetRes = await opsPost(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/ops", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://localhost:3000" },
        body: JSON.stringify({ action: "update_setting", key: "ai_monthly_budget_cents", value: 25000 }),
      })
    );
    expect(setBudgetRes.status).toBe(200);

    // 7. Privacy GET is strictly read-only (does not mutate state)
    const privCreateRes = await privacyPost(
      new NextRequest("http://localhost:3000/api/v1/privacy-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "access",
          requesterEmail: "chidi@example.com",
          details: "Requesting a copy of my submitted recruitment data under NDPA 2023.",
        }),
      })
    );
    expect(privCreateRes.status).toBe(200);

    const privGetRes = await privacyGet(
      new NextRequest("http://localhost:3000/api/v1/privacy-requests?verify=dummy-scanner-token")
    );
    expect(privGetRes.status).toBe(200);
    const privGetJson = await privGetRes.json();
    expect(privGetJson.requiresConfirmation).toBe(true);
  });
});
