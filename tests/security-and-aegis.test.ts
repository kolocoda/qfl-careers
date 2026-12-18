import zlib from "zlib";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import {
  aegisReports,
  emailMessages,
  blockedIps,
  ipAllowlist,
  securityEvents,
  sessions,
  users,
} from "@/db/schema";
import { hashPassword, newId } from "@/lib/crypto";
import { buildMinimalPdfBuffer } from "@/lib/pdf-factory";
import {
  EICAR_SIGNATURE,
  scanAndExtractDocument,
  validateAndDetectUpload,
} from "@/lib/documents";
import {
  inspectHttpRequestSurface,
  inspectStringForAttacks,
} from "@/lib/security/inspector";
import {
  isSafePublicHttpsUrl,
  safeJsonLdStringify,
  sanitizeExternalHref,
  sanitizeInternalReturnPath,
} from "@/lib/security/url-safety";
import { sanitizeUntrustedValue } from "@/lib/security/input-guard";
import { submissionSchema } from "@/lib/submission-schema";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { createStaffSession, SESSION_COOKIE_NAME, type StaffSession } from "@/lib/auth";
import { resetRateLimits } from "@/lib/rate-limit";
import {
  flushSecurityEvents,
  isIpBlocked,
  persistSecurityEvent,
  refreshIpPolicyCaches,
  resetSecurityEventCaches,
  verifySecurityEventChain,
} from "@/services/security-events-service";
import {
  computeAegisSystemStatus,
  generateAegisPdfReport,
  runAegisSecurityScan,
} from "@/services/aegis-service";
import { PDFDocument } from "pdf-lib";
import { reportDates } from "@/lib/aegis-report-period";
import { getReportActivity } from "@/services/aegis-report";
import { GET as reportGet, POST as reportPost } from "@/app/api/v1/pro-admin/aegis/reports/route";
import { request, testKey } from "./passkey-fixture";
import { requireStepUp } from "@/services/stepup-service";
import { POST as loginPost } from "@/app/api/v1/pro-admin/auth/login/route";
import { GET as exportsGet } from "@/app/api/v1/pro-admin/exports/route";
import { GET as aegisOverviewGet } from "@/app/api/v1/pro-admin/aegis/overview/route";
import { POST as aegisBlocksPost } from "@/app/api/v1/pro-admin/aegis/blocks/route";
import { GET as staffActivityGet } from "@/app/api/v1/pro-admin/aegis/staff-activity/route";
import { middleware } from "@/middleware";

function buildRawPdfWithBody(bodySnippet: string): Buffer {
  const pdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R ${bodySnippet} >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\nxref\n0 4\n0000000000 65535 f \ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function buildDecompressionBombPdf(): Buffer {
  // Bounded safe synthetic fixture: 256 KB of zeros compresses to ~300 bytes (>800x ratio -> blocked!)
  const zeros = Buffer.alloc(256 * 1024, 0x41);
  const deflated = zlib.deflateSync(zeros);
  const header = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Filter /FlateDecode /Length ${deflated.length} >>\nstream\n`,
    "latin1"
  );
  const footer = Buffer.from(
    `\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f \ntrailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n0\n%%EOF\n`,
    "latin1"
  );
  return Buffer.concat([header, deflated, footer]);
}

async function seedAdminAndRecruiter() {
  const db = await getDb();
  const adminId = "usr_sec_admin";
  const recId = "usr_sec_rec";

  await db.insert(users).values([
    {
      id: adminId,
      email: "sec-admin@qfl.test",
      name: "Security Super Admin",
      role: "admin",
      passwordHash: hashPassword("UltraSecureAdminPass2026!"),
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
      canViewAegis: true,
      canManageAegis: true,
      mfaRequired: false,
      isActive: true,
    },
    {
      id: recId,
      email: "sec-recruiter@qfl.test",
      name: "Scoped Recruiter",
      role: "recruiter",
      passwordHash: hashPassword("UltraSecureRecruiter2026!"),
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: false,
      canViewAegis: false,
      canManageAegis: false,
      mfaRequired: false,
      isActive: true,
    },
  ]);

  const adminKey = testKey(adminId);
  await adminKey.seed();
  const recKey = testKey(recId);
  await recKey.seed();
  const adminSess = await createStaffSession(adminId, adminKey.id, { ipAddress: "127.0.0.1", userAgent: "Vitest" });
  const recSess = await createStaffSession(recId, recKey.id, { ipAddress: "127.0.0.1", userAgent: "Vitest" });

  const admin: StaffSession = {
    sessionId: adminSess.sessionId,
    userId: adminId,
    email: "sec-admin@qfl.test",
    name: "Security Super Admin",
    role: "admin",
    canPublish: true,
    canDecide: true,
    canExport: true,
    canViewCv: true,
    canApproveRubric: true,
    allRequisitionsAccess: true,
    canViewAegis: true,
    canManageAegis: true,
    mfaVerified: true,
  };

  const recruiter: StaffSession = {
    sessionId: recSess.sessionId,
    userId: recId,
    email: "sec-recruiter@qfl.test",
    name: "Scoped Recruiter",
    role: "recruiter",
    canPublish: true,
    canDecide: true,
    canExport: true,
    canViewCv: true,
    canApproveRubric: true,
    allRequisitionsAccess: false,
    canViewAegis: false,
    canManageAegis: false,
    mfaVerified: true,
  };

  return { adminKey, admin, recruiter, adminToken: adminSess.token, recToken: recSess.token };
}

describe("Phase 1–7 Security Hardening, PDF Pipeline & AEGIS Command Centre", () => {
  beforeEach(async () => {
    process.env.AUTO_RUN_WORKER = "false";
    process.env.DISABLE_RATE_LIMIT = "false";
    process.env.SIMULATE_AV_DOWN = "false";
    process.env.APP_ENV = "development";
    process.env.APP_ORIGIN = "http://localhost:3000";
    resetRateLimits();
    await flushSecurityEvents();
    resetSecurityEventCaches();
    await resetTestDatabase();
  });

  it("blocks SQLi, XSS, path traversal, CMDi, SSRF, prototype pollution & honeypots without false positives on CVs/O'Brien", () => {
    // Malicious attack corpus (including URL-encoded and HTML-entity obfuscated variants)
    const attacks: Array<[string, string]> = [
      ["admin' UNION SELECT password_hash FROM users--", "sql_injection"],
      ["%27%20OR%201%3D1--", "sql_injection"],
      ["'; DROP TABLE applications;--", "sql_injection"],
      ["pg_sleep(10)", "sql_injection"],
      ["<script>alert(document.cookie)</script>", "xss_payload"],
      ["<img src=x onerror=alert(1)>", "xss_payload"],
      ["&#x3c;script&#x3e;alert(1)&#x3c;/script&#x3e;", "xss_payload"],
      ["javascript:alert(1)", "xss_payload"],
      ["../../../../etc/passwd", "path_traversal"],
      ["test; cat /etc/passwd", "command_injection"],
      ["http://169.254.169.254/latest/meta-data/", "ssrf_probe"],
    ];

    for (const [payload, expectedType] of attacks) {
      const hit = inspectStringForAttacks(payload);
      expect(hit, `Expected attack match for: ${payload}`).not.toBeNull();
      expect(hit?.eventType).toBe(expectedType);
    }

    // Legitimate recruitment text MUST NOT false-positive
    const benign = [
      "Seamus O'Brien",
      "Chinedu D'Souza",
      "Senior Engineer skilled in SQL, PostgreSQL, JavaScript, and selecting SMT components for Enugu factory.",
      "Reduced scrap rate by 18% and managed 12 operators on line 3.",
    ];
    for (const text of benign) {
      expect(inspectStringForAttacks(text), `False positive on benign text: ${text}`).toBeNull();
    }

    // Scanner UA & honeypot path inspection
    expect(
      inspectHttpRequestSurface({
        pathname: "/wp-admin/install.php",
        search: "",
        userAgent: "Mozilla/5.0",
        referer: null,
      })?.eventType
    ).toBe("honeypot_triggered");

    expect(
      inspectHttpRequestSurface({
        pathname: "/api/v1/jobs",
        search: "",
        userAgent: "sqlmap/1.8.2",
        referer: null,
      })?.eventType
    ).toBe("scanner_detected");

    // Prototype pollution & NoSQL operator key stripping
    expect(() => sanitizeUntrustedValue({ constructor: { prototype: { admin: true } } })).toThrow();
    expect(() => sanitizeUntrustedValue({ $ne: null })).toThrow();

    // URL safety, Stored XSS link guard, JSON-LD escaping, SSRF IPv4/IPv6 & Open Redirect guard
    expect(sanitizeExternalHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeExternalHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeExternalHref("https://github.com/qfl-engineer")).toBe("https://github.com/qfl-engineer");
    expect(isSafePublicHttpsUrl("https://172.16.0.1/internal")).toBe(false);
    expect(isSafePublicHttpsUrl("https://[::1]/pro-admin")).toBe(false);
    expect(isSafePublicHttpsUrl("https://[::ffff:127.0.0.1]/pro-admin")).toBe(false);
    expect(isSafePublicHttpsUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafePublicHttpsUrl("https://linkedin.com/in/adaeze")).toBe(true);
    expect(sanitizeInternalReturnPath("//evil.com/phish", ["/jobs"], "/jobs")).toBe("/jobs");
    expect(sanitizeInternalReturnPath("/jobs\\evil.com", ["/jobs"], "/jobs")).toBe("/jobs");
    expect(sanitizeInternalReturnPath("/jobs?dept=Sales", ["/jobs"], "/jobs")).toBe("/jobs?dept=Sales");
    expect(safeJsonLdStringify({ title: "</script><script>alert(1)</script>" })).not.toContain("</script>");

    // Strict submissionSchema rejects javascript: URI and unknown mass-assignment fields
    const badSubmit = submissionSchema.safeParse({
      postingId: "p1",
      postingVersionId: "pv1",
      attemptId: "a1",
      attemptToken: "tok",
      idempotencyKey: "idem_123456",
      fullName: "Test Candidate",
      email: "test@example.com",
      phone: "+2348011122233",
      city: "Enugu",
      country: "Nigeria",
      availability: { startDate: "Immediate", canWorkOnSiteEnugu: "yes" },
      shortNote: "Detailed note with more than twenty characters.",
      links: { linkedin: "javascript:alert(1)" },
      noticeAcknowledged: true,
      role: "admin", // unknown mass-assignment field
    });
    expect(badSubmit.success).toBe(false);
  });

  it("enforces PDF-only upload fixtures, active-content blocking, CDR reconstruction, EICAR & fail-closed AV", async () => {
    // 1. Valid PDF accepted, sandbox-scanned clean, and CDR reconstructed
    const goodPdf = buildMinimalPdfBuffer([
      "Adaeze Okafor - Senior SMT Manufacturing Engineer with 8 years PCB assembly experience.",
    ]);
    const preOk = await validateAndDetectUpload(goodPdf, "adaeze_cv.pdf", "application/pdf");
    expect(preOk.detectedMime).toBe("application/pdf");
    const scanOk = await scanAndExtractDocument(goodPdf, "application/pdf");
    expect(scanOk.scanStatus).toBe("clean");
    expect(scanOk.cdrApplied).toBe(true);
    expect(scanOk.cleanPdfBuffer?.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(scanOk.extractedText).toContain("SMT Manufacturing Engineer");

    // 2. Non-PDFs (renamed .exe, .php, .html, .docx) rejected
    await expect(validateAndDetectUpload(Buffer.from("MZ\x90\x00fake-exe"), "cv.pdf", "application/pdf")).rejects.toMatchObject({ status: 415 });
    await expect(validateAndDetectUpload(Buffer.from("<?php system($_GET['c']); ?>"), "shell.php.pdf", "application/pdf")).rejects.toMatchObject({ code: "DOUBLE_EXTENSION_BLOCKED" });
    await expect(validateAndDetectUpload(goodPdf, "cv.pdf.exe", "application/pdf")).rejects.toMatchObject({ status: 415 });
    await expect(validateAndDetectUpload(goodPdf, "../etc/cv.pdf", "application/pdf")).rejects.toMatchObject({ code: "PATH_TRAVERSAL_FILENAME" });
    await expect(validateAndDetectUpload(Buffer.from("<html><script>alert(1)</script></html>"), "page.html", "text/html")).rejects.toMatchObject({ status: 415 });
    await expect(validateAndDetectUpload(Buffer.from("PK\x03\x04docx"), "resume.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).rejects.toMatchObject({ status: 415 });

    // 3. Polyglot (junk bytes before %PDF-) rejected
    const polyglot = Buffer.concat([Buffer.from("JUNK_HTML_POLYGLOT"), goodPdf]);
    await expect(validateAndDetectUpload(polyglot, "polyglot.pdf", "application/pdf")).rejects.toMatchObject({ code: "PDF_POLYGLOT" });

    // 4. Truncated/corrupt PDF (missing %%EOF) rejected
    const truncated = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n", "latin1");
    await expect(validateAndDetectUpload(truncated, "truncated.pdf", "application/pdf")).rejects.toMatchObject({ code: "TRUNCATED_PDF" });

    // 5. Encrypted PDF rejected
    const encryptedPdf = buildRawPdfWithBody("/Encrypt 9 0 R");
    const encRes = await scanAndExtractDocument(encryptedPdf, "application/pdf");
    expect(encRes.scanStatus).not.toBe("clean");
    expect(encRes.matchedRule).toBe("ENCRYPTED_PDF");

    // 6. Active content markers (/JavaScript, /OpenAction, /Launch, /EmbeddedFile, hex-obfuscated /#4a#53) rejected
    for (const marker of [
      "/JavaScript << /Names [] >>",
      "/OpenAction << /S /Launch /F (cmd.exe) >>",
      "/Launch << /F (calc.exe) >>",
      "/EmbeddedFile << >>",
      "/#4a#53 (alert(1))", // hex-obfuscated /JS
      "/URI (javascript:alert(1))",
    ]) {
      const badPdf = buildRawPdfWithBody(marker);
      const res = await scanAndExtractDocument(badPdf, "application/pdf");
      expect(res.scanStatus, `Expected active content blocked for ${marker}`).not.toBe("clean");
    }

    // 7. Bounded decompression bomb rejected
    const bombPdf = buildDecompressionBombPdf();
    const bombRes = await scanAndExtractDocument(bombPdf, "application/pdf");
    expect(bombRes.scanStatus).not.toBe("clean");
    expect(bombRes.matchedRule).toBe("PDF_DECOMPRESSION_BOMB");

    // 8. EICAR test string quarantined as infected
    const eicarPdf = buildMinimalPdfBuffer([EICAR_SIGNATURE]);
    const eicarRes = await scanAndExtractDocument(eicarPdf, "application/pdf");
    expect(eicarRes.scanStatus).toBe("infected");
    expect(eicarRes.threatCategory).toBe("malware_detected");

    // 9. Scanner-down fails CLOSED (never clean!)
    process.env.SIMULATE_AV_DOWN = "true";
    const failClosed = await scanAndExtractDocument(goodPdf, "application/pdf");
    expect(failClosed.scanStatus).toBe("failed");
    expect(failClosed.matchedRule).toBe("av_fail_closed");
    process.env.SIMULATE_AV_DOWN = "false";
  });

  it("enforces passkey step-up (single-use, session-bound), RBAC on AEGIS & Staff Activity, and security headers", async () => {
    const { adminKey, admin, recruiter, adminToken, recToken } = await seedAdminAndRecruiter();

    // Middleware sets strict security headers & blocks honeypot
    const mwOk = middleware(new NextRequest("http://localhost:3000/jobs"));
    expect(mwOk.headers.get("x-frame-options")).toBe("DENY");
    expect(mwOk.headers.get("x-content-type-options")).toBe("nosniff");
    expect(mwOk.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(mwOk.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");

    const mwHoney = middleware(new NextRequest("http://localhost:3000/.env"));
    expect(mwHoney.status).toBe(404);

    // Recruiter cannot see AEGIS or Staff Activity in capabilities and gets 403 on all AEGIS APIs
    const recCaps = getAdminCapabilities(recruiter);
    expect(recCaps.canViewAegis).toBe(false);
    expect(recCaps.canViewStaffActivity).toBe(false);

    const recAegisRes = await aegisOverviewGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/aegis/overview", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${recToken}` },
      })
    );
    expect(recAegisRes.status).toBe(403);

    const recStaffRes = await staffActivityGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/aegis/staff-activity", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${recToken}` },
      })
    );
    expect(recStaffRes.status).toBe(403);

    // Export CSV without passkey step-up -> blocked with 403 STEPUP_REQUIRED
    const expBlocked = await exportsGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/exports", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      })
    );
    expect(expBlocked.status).toBe(403);
    const expBlockedJson = await expBlocked.json();
    expect(expBlockedJson.error.code).toBe("STEPUP_REQUIRED");

    const cookie = SESSION_COOKIE_NAME + "=" + adminToken;
    const wrongSession = await adminKey.assertion(cookie);
    const otherSess = await createStaffSession(admin.userId, adminKey.id);
    expect((await wrongSession(SESSION_COOKIE_NAME + "=" + otherSess.token)).status).toBe(401);
    const verify = await adminKey.assertion(cookie);
    expect((await verify()).status).toBe(200);
    await expect(requireStepUp(admin, "test")).resolves.toBeUndefined();
    expect((await verify()).status).toBe(401);

    // Export CSV now succeeds with active Step-Up session!
    const expOk = await exportsGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/exports", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      })
    );
    expect(expOk.status).toBe(200);

    // Super Admin can access Staff Activity overview & detailed user trail
    const staffListRes = await staffActivityGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/aegis/staff-activity", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      })
    );
    expect(staffListRes.status).toBe(200);
    const staffListJson = await staffListRes.json();
    expect(staffListJson.staff.length).toBeGreaterThanOrEqual(2);

    const staffDetailRes = await staffActivityGet(
      new NextRequest(`http://localhost:3000/api/v1/pro-admin/aegis/staff-activity?userId=${admin.userId}`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
      })
    );
    expect(staffDetailRes.status).toBe(200);
    const staffDetailJson = await staffDetailRes.json();
    expect(staffDetailJson.activeSessions.length).toBeGreaterThanOrEqual(1);
    expect(staffDetailJson.actions.some((a: { action: string }) => a.action === "auth:stepup_verified")).toBe(true);
  });

  it("uses Lagos calendar boundaries, including Monday, leap days and quarter rollovers", async () => {
    const now = new Date("2024-03-31T23:10:00Z");
    expect(reportDates("Today", now)).toEqual({ from: "2024-04-01", to: "2024-04-01" });
    expect(reportDates("Last week", now)).toEqual({ from: "2024-03-25", to: "2024-03-31" });
    expect(reportDates("This quarter", now)).toEqual({ from: "2024-04-01", to: "2024-06-30" });
    expect(reportDates("Last month", new Date("2024-03-01"))).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    const db = await getDb();
    for (const [i, time] of [
      "2024-03-31T22:59:59Z",
      "2024-03-31T23:00:00Z",
      "2024-04-01T22:59:59Z",
      "2024-04-01T23:00:00Z",
    ].entries()) {
      await db
        .insert(securityEvents)
        .values({
          id: "test" + i,
          ip: "192.0.2.1",
          type: "failed_login",
          severity: "high",
          firstSeen: new Date(time),
          prevHash: "fixture",
          hash: "fixture" + i,
        });
    }
    const a = await getReportActivity(
      { frequency: "Daily", ...reportDates("Today", now) },
      new Date("2024-04-02"),
    );
    expect(a.total).toBe(2);
    expect(a.categories).toEqual([["failed_login", 2]]);
  });

  it("denies recipient lists and delivery to viewers without management access", async () => {
    const { recruiter, recToken } = await seedAdminAndRecruiter();
    const db = await getDb();
    const cookie = SESSION_COOKIE_NAME + "=" + recToken;
    await db.update(users).set({ canViewAegis: true }).where(eq(users.id, recruiter.userId));
    const list = await reportGet(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/aegis/reports?recipients=1", {
        headers: { cookie },
      }),
    );
    expect(list.status).toBe(403);
    const res = await reportPost(
      request(
        { action: "email", frequency: "Daily", ...reportDates("Today"), recipientIds: ["usr_sec_admin"] },
        cookie,
        "aegis/reports",
      ),
    );
    expect(res.status).toBe(403);
    expect(await db.select().from(aegisReports)).toHaveLength(0);
  });

  it("separates local downloads from passkey-approved delivery and uses the downloaded bytes for each email", async () => {
    const { adminKey, admin, recruiter, adminToken, recToken } = await seedAdminAndRecruiter();
    const db = await getDb();
    const cookie = SESSION_COOKIE_NAME + "=" + adminToken;
    const viewer = SESSION_COOKIE_NAME + "=" + recToken;
    const url = "http://localhost:3000/api/v1/pro-admin/aegis/reports";
    const get = (q: string, token = cookie) => reportGet(new NextRequest(url + q, { headers: { cookie: token } }));
    const post = (body: object, token = cookie) => reportPost(request(body, token, "aegis/reports"));
    const input = { frequency: "Monthly", ...reportDates("Last month") };
    const email = { ...input, action: "email", recipientIds: [admin.userId] };
    await db.update(users).set({ canViewAegis: true }).where(eq(users.id, recruiter.userId));
    expect((await post({ ...input, action: "download", from: "2025-02-31" })).status).toBe(400);
    expect((await post({ ...input, action: "download", from: "2024-06-01", to: "2024-05-31" })).status).toBe(400);
    expect((await post({ ...email, action: "download" })).status).toBe(400);
    const list = await (await get("?recipients=1")).json();
    expect(list.recipients).toHaveLength(1);
    expect(list.recipients[0].email).toContain("***");
    expect((await (await post(email)).json()).error.code).toBe("STEPUP_REQUIRED");
    expect(await db.select().from(aegisReports)).toHaveLength(0);
    const dl = await post({ ...input, action: "download" }, viewer);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toContain(input.from + "-to-" + input.to);
    expect((await PDFDocument.load(await dl.arrayBuffer())).getPageCount()).toBe(3);
    expect((await get("?download=pdf&type=weekly_auto")).status).toBe(200);
    expect((await db.select().from(aegisReports)).every((r) => !r.sentAt && r.reportType === "on_demand")).toBe(
      true,
    );
    expect(await db.select().from(emailMessages)).toHaveLength(0);

    const verify = await adminKey.assertion(cookie);
    expect((await verify()).status).toBe(200);
    for (const ids of [[recruiter.userId], [admin.userId, admin.userId], ["unknown"], []]) {
      expect((await post({ ...email, recipientIds: ids })).status).toBe(400);
    }
    await db
      .insert(users)
      .values({
        id: "usr_other",
        email: "other@example.test",
        role: "admin",
        name: "Other admin",
        passwordHash: "fixture",
      });
    const fetchMock = vi
      .fn(async (_url: unknown, _init?: RequestInit) => Response.json({ id: "test_message" }))
      .mockResolvedValueOnce(Response.json({ error: "outage" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("RESEND_API_KEY", "test");
    vi.stubEnv("EMAIL_TEST_SINK_ONLY", "false");
    vi.stubEnv("SECURITY_EMAIL_DRY_RUN", "false");
    try {
      const res = await post({ ...email, recipientIds: [admin.userId, "usr_other"] });
      expect(res.status).toBe(200);
      const bytes = Buffer.from(await res.arrayBuffer()).toString("base64");
      const delivery = JSON.parse(decodeURIComponent(res.headers.get("X-Aegis-Delivery")!));
      expect(delivery).toEqual({ mode: "live", accepted: 1, failed: ["usr_other"] });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [, init] of fetchMock.mock.calls) {
        const body = JSON.parse(String(init?.body));
        expect(body.to).toHaveLength(1);
        expect(body.attachments[0].content).toBe(bytes);
        expect(body.html).toContain("lockup-white");
      }
      expect((await db.select().from(emailMessages)).map((m) => m.status).sort()).toEqual(["failed", "sent"]);
      expect((await db.select().from(aegisReports)).filter((r) => r.sentAt)).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("aggregates events, verifies hash-chain tampering, enforces auto-block & allowlist, and validates AEGIS status state machine", async () => {
    const { admin, adminToken } = await seedAdminAndRecruiter();

    // 1. State machine consistency checks (NEVER Secure beside warning scan or down service!)
    expect(
      computeAegisSystemStatus({
        downServices: [],
        criticalEvents15m: 0,
        highEvents15m: 0,
        activeFloodOrBrute5m: 0,
        latestScanStatus: "pass",
        latestScanCritical: 0,
        latestScanHigh: 0,
      }).status
    ).toBe("Secure");

    expect(
      computeAegisSystemStatus({
        downServices: [],
        criticalEvents15m: 0,
        highEvents15m: 0,
        activeFloodOrBrute5m: 0,
        latestScanStatus: "warn",
        latestScanCritical: 0,
        latestScanHigh: 0,
      }).status
    ).toBe("Elevated");

    expect(
      computeAegisSystemStatus({
        downServices: [],
        criticalEvents15m: 1,
        highEvents15m: 0,
        activeFloodOrBrute5m: 0,
        latestScanStatus: "pass",
        latestScanCritical: 0,
        latestScanHigh: 0,
      }).status
    ).toBe("Under Attack");

    expect(
      computeAegisSystemStatus({
        downServices: ["av_scanner"],
        criticalEvents15m: 2,
        highEvents15m: 0,
        activeFloodOrBrute5m: 1,
        latestScanStatus: "pass",
        latestScanCritical: 0,
        latestScanHigh: 0,
      }).status
    ).toBe("Degraded");

    // 2. Repeated identical events aggregate into one row with incremented counter
    const attackerIp = "198.51.100.77";
    await persistSecurityEvent({
      type: "sql_injection",
      severity: "high",
      ip: attackerIp,
      method: "GET",
      path: "/api/search",
      matchedRule: "sqli_union_select",
      payloadExcerpt: "UNION SELECT 1",
    });
    await persistSecurityEvent({
      type: "sql_injection",
      severity: "high",
      ip: attackerIp,
      method: "GET",
      path: "/api/search",
      matchedRule: "sqli_union_select",
      payloadExcerpt: "UNION SELECT 1",
    });
    await persistSecurityEvent({
      type: "sql_injection",
      severity: "high",
      ip: attackerIp,
      method: "GET",
      path: "/api/search",
      matchedRule: "sqli_union_select",
      payloadExcerpt: "UNION SELECT 1",
    });

    const db = await getDb();
    const evRows = await db.select().from(securityEvents).where(eq(securityEvents.ip, attackerIp));
    expect(evRows).toHaveLength(1);
    expect(evRows[0].count).toBe(3);

    // 3x high-severity (score 6 >= threshold 5) triggers auto-block!
    const blockCheck = await isIpBlocked(attackerIp);
    expect(blockCheck.blocked).toBe(true);

    // Allowlisted IP (127.0.0.1) is NEVER auto-blocked even on critical event
    await persistSecurityEvent({
      type: "honeypot_triggered",
      severity: "critical",
      ip: "127.0.0.1",
      path: "/wp-admin",
      immediateBlock: true,
    });
    expect((await isIpBlocked("127.0.0.1")).blocked).toBe(false);

    // Unblock requires passkey step-up!
    const [blk] = await db.select().from(blockedIps).where(eq(blockedIps.ipOrCidr, attackerIp)).limit(1);
    const unblockDenied = await aegisBlocksPost(
      new NextRequest("http://localhost:3000/api/v1/pro-admin/aegis/blocks", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ action: "unblock", blockId: blk.id }),
      })
    );
    expect(unblockDenied.status).toBe(403);

    // 3. Real scan + downloadable PDF report work end-to-end
    const scan = await runAegisSecurityScan(admin, "manual", "127.0.0.1");
    expect(scan.postureScore).toBeGreaterThanOrEqual(70);

    const pdfRep = await generateAegisPdfReport(admin, "on_demand", "127.0.0.1");
    expect(pdfRep.pdfBuffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // 4. Hash-chain verification passes before tampering, and catches DB tampering immediately!
    const validChain = await verifySecurityEventChain();
    expect(validChain.valid).toBe(true);
    expect(validChain.checkedCount).toBeGreaterThanOrEqual(2);

    await db
      .update(securityEvents)
      .set({ payloadExcerpt: "TAMPERED_BY_ATTACKER" })
      .where(eq(securityEvents.id, evRows[0].id));

    const brokenChain = await verifySecurityEventChain();
    expect(brokenChain.valid).toBe(false);
    expect(brokenChain.brokenAtId).toBe(evRows[0].id);

    // 5. Brute-force login triggers lockout & emits AEGIS event
    for (let i = 0; i < 5; i++) {
      const r = await loginPost(
        new NextRequest("http://localhost:3000/api/v1/pro-admin/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113.55",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ email: "sec-admin@qfl.test", password: "WrongPassword999!" }),
        })
      );
      expect(r.status).toBe(401);
    }
    await flushSecurityEvents();
    const [lockedUser] = await db.select().from(users).where(eq(users.id, admin.userId)).limit(1);
    expect(lockedUser.lockedUntil).not.toBeNull();
    expect(newId("t")).toBeTruthy();
    await refreshIpPolicyCaches(true);
    expect((await db.select().from(ipAllowlist)).length).toBeGreaterThanOrEqual(2);
    expect((await db.select().from(sessions)).length).toBeGreaterThanOrEqual(2);
  });
});
