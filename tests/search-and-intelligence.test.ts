import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import {
  aiToolCalls,
  aiUsageEvents,
  requisitionAssignments,
  roleProfiles,
  rubricVersions,
  systemSettings,
  users,
} from "@/db/schema";
import { hashPassword, newId } from "@/lib/crypto";
import { buildMinimalPdfBuffer } from "@/lib/pdf-factory";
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
import {
  deleteRecentSearch,
  executeUniversalSearch,
  getPermittedQuickMenu,
  listRecentSearches,
  saveRecentSearch,
} from "@/services/search-service";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { executeAiTool } from "@/services/ai-tools-service";
import {
  getAiModelById,
  listAiModels,
  updateAiModelConfig,
} from "@/services/ai-models-service";
import {
  checkUsageAllowance,
  getAdminAiUsageDashboard,
  recordAiUsageEvent,
  upsertAiUserLimit,
} from "@/services/ai-usage-service";
import {
  generatePlatformInsights,
  listPlatformInsights,
  runScheduledInsights,
  listSavedReports,
  mutateSavedReport,
  renderReportSpecAsCsv,
} from "@/services/intelligence-service";
import type { StaffSession } from "@/lib/auth";

async function seedUsers(): Promise<{
  admin: StaffSession;
  scopedRecruiter: StaffSession;
  reviewerNoCv: StaffSession;
}> {
  const db = await getDb();
  const add = async (
    id: string,
    email: string,
    name: string,
    role: StaffSession["role"],
    flags: Partial<StaffSession>
  ): Promise<StaffSession> => {
    await db.insert(users).values({
      id,
      email,
      name,
      role,
      passwordHash: hashPassword("TestPass2026!"),
      canPublish: flags.canPublish ?? false,
      canDecide: flags.canDecide ?? false,
      canExport: flags.canExport ?? false,
      canViewCv: flags.canViewCv ?? false,
      canApproveRubric: flags.canApproveRubric ?? false,
      allRequisitionsAccess: flags.allRequisitionsAccess ?? false,
      canUseIntelligence: true,
      canViewAllIntelligence: role === "admin",
      canManageAiModels: role === "admin",
      canViewAllAiUsage: role === "admin",
      isActive: true,
    });
    return {
      sessionId: `sess_${id}`,
      userId: id,
      email,
      name,
      role,
      canPublish: flags.canPublish ?? false,
      canDecide: flags.canDecide ?? false,
      canExport: flags.canExport ?? false,
      canViewCv: flags.canViewCv ?? false,
      canApproveRubric: flags.canApproveRubric ?? false,
      allRequisitionsAccess: flags.allRequisitionsAccess ?? false,
      canUseIntelligence: true,
      canViewAllIntelligence: role === "admin",
      canManageAiModels: role === "admin",
      canViewAllAiUsage: role === "admin",
      mfaVerified: true,
    };
  };

  return {
    admin: await add("usr_si_admin", "admin@si.test", "SI Admin", "admin", {
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
    }),
    scopedRecruiter: await add("usr_si_rec", "rec@si.test", "Scoped Recruiter", "recruiter", {
      canPublish: false,
      canDecide: true,
      canExport: false,
      canViewCv: true,
      allRequisitionsAccess: false,
    }),
    reviewerNoCv: await add("usr_si_rev", "rev@si.test", "Reviewer No CV", "reviewer", {
      canViewCv: false,
      allRequisitionsAccess: false,
    }),
  };
}

async function publishAndSubmit(
  sourceId: string,
  slug: string,
  candidateName: string,
  email: string,
  cvText: string,
  admin: StaffSession
) {
  const db = await getDb();
  const [prof] = await db.select().from(roleProfiles).where(eq(roleProfiles.sourceId, sourceId)).limit(1);
  const created = await createRequisitionAndPostingFromProfile({ profileId: prof.id, slug, actor: admin });
  if (created.requisitionId) {
    await approveRequisitionGates({
      requisitionId: created.requisitionId,
      gates: ["content", "funding", "pay"],
      budgetApprovalRef: `BUD-${sourceId}`,
      actor: admin,
    });
    const [rub] = await db
      .select()
      .from(rubricVersions)
      .where(eq(rubricVersions.requisitionId, created.requisitionId))
      .limit(1);
    if (rub) {
      await saveAndApproveRubric({
        requisitionId: created.requisitionId,
        mustHaves: rub.mustHaves,
        criteria: rub.criteria,
        approve: true,
        actor: admin,
      });
    }
  }
  await transitionPostingState({ postingId: created.postingId, action: "publish", actor: admin });
  const detail = (await getPublicPostingBySlug(slug))!;
  const att = await createSubmissionAttempt({
    postingId: created.postingId,
    postingVersionId: created.postingVersionId,
  });
  const doc = await uploadAttemptDocument({
    attemptId: att.attemptId,
    attemptToken: att.attemptToken,
    buffer: buildMinimalPdfBuffer([cvText]),
    filename: `${slug}.pdf`,
    declaredMime: "application/pdf",
  });
  const isInterest = prof.classification === "pos_interest";
  await submitApplicationOrInterest({
    expectedIntakeType: isInterest ? "interest" : "application",
    postingId: created.postingId,
    postingVersionId: created.postingVersionId,
    attemptId: att.attemptId,
    attemptToken: att.attemptToken,
    idempotencyKey: `idem_${slug}`,
    documentId: doc.documentId,
    fullName: candidateName,
    email,
    phone: "+2348011122233",
    city: "Enugu",
    country: "Nigeria",
    availability: { startDate: "Now", canWorkOnSiteEnugu: "yes" },
    shortNote: "Testing universal search and AI intelligence RBAC scoping.",
    answers: { [detail.questions[0].id]: "Detailed track record in Nigeria." },
    noticeVersion: "2026-12-15-v1",
    noticeAcknowledged: true,
    provisionalAcknowledged: isInterest,
  });
  await processOutboxBatch(20);
  await processOutboxBatch(20);
  return created;
}

describe("Universal Search, AI Intelligence, Usage Ledger & Quota Hooks", () => {
  beforeEach(async () => {
    process.env.AUTO_RUN_WORKER = "false";
    process.env.DISABLE_RATE_LIMIT = "true";
    process.env.AI_ENFORCE_LIMITS = "false";
    await resetTestDatabase();
  });

  it("respects the summary schedule, deduplicates retries and protects platform-wide results", async () => {
    const { admin, scopedRecruiter } = await seedUsers();
    const db = await getDb();
    const monday = new Date("2026-12-14T06:00:00Z");
    const tuesday = new Date("2026-12-15T06:00:00Z");
    const key = "ai_insights_schedule";
    await db.update(systemSettings).set({ value: "off" }).where(eq(systemSettings.key, key));
    expect(await runScheduledInsights(monday)).toBeUndefined();
    await db.update(systemSettings).set({ value: "weekly" }).where(eq(systemSettings.key, key));
    expect(await runScheduledInsights(tuesday)).toBeUndefined();
    const first = await runScheduledInsights(monday);
    expect(first).toMatchObject({ scheduleType: "weekly", generatedBy: null });
    expect((await runScheduledInsights(monday))?.id).toBe(first?.id);
    await db.update(systemSettings).set({ value: "daily" }).where(eq(systemSettings.key, key));
    expect((await runScheduledInsights(tuesday))?.scheduleType).toBe("daily");
    expect(await listPlatformInsights(admin)).toHaveLength(2);
    expect(await listPlatformInsights(scopedRecruiter)).toHaveLength(0);
    const own = await generatePlatformInsights(scopedRecruiter);
    expect(await listPlatformInsights(scopedRecruiter)).toEqual([own]);
  });

  it("enforces strict RBAC & CV permissions in Universal Search and manages per-user search history", async () => {
    const { admin, scopedRecruiter, reviewerNoCv } = await seedUsers();
    await importCatalogueProfiles({ actorId: admin.userId, actorRole: admin.role });

    const reqSales = await publishAndSubmit(
      "QFL-010",
      "sales-search",
      "Chinedu Telecom",
      "chinedu@example.com",
      "Expert in Kubernetes and 5G telecom router hardware deployments across West Africa.",
      admin
    );
    const reqFactory = await publishAndSubmit(
      "QFL-001",
      "factory-search",
      "Ngozi SMT",
      "ngozi@example.com",
      "Expert in Hanwha DECAN SMT pick and place line commissioning and Kubernetes factory telemetry.",
      admin
    );
    await publishAndSubmit(
      "QFL-058",
      "pos-search",
      "Emeka POS",
      "emeka@example.com",
      "POS terminal merchant onboarding and Kubernetes fintech gateway.",
      admin
    );

    // Assign scopedRecruiter & reviewerNoCv ONLY to reqSales
    const db = await getDb();
    await db.insert(requisitionAssignments).values([
      {
        id: newId("rass"),
        userId: scopedRecruiter.userId,
        requisitionId: reqSales.requisitionId!,
        accessLevel: "recruiter",
        canViewCv: true,
      },
      {
        id: newId("rass"),
        userId: reviewerNoCv.userId,
        requisitionId: reqSales.requisitionId!,
        accessLevel: "reviewer",
        canViewCv: false,
      },
    ]);

    // Admin sees both applications, CVs, and POS interest for "Kubernetes"
    const adminRes = await executeUniversalSearch(admin, { q: "Kubernetes" });
    expect(adminRes.counts.cvs).toBeGreaterThanOrEqual(2);
    expect(adminRes.counts.pos_interest).toBeGreaterThanOrEqual(1);

    // Scoped Recruiter sees ONLY reqSales CV, ZERO reqFactory records, ZERO POS interest!
    const recRes = await executeUniversalSearch(scopedRecruiter, { q: "Kubernetes" });
    expect(recRes.counts.cvs).toBe(1);
    expect(recRes.counts.pos_interest).toBe(0);
    const recFactorySearch = await executeUniversalSearch(scopedRecruiter, { q: "Ngozi" });
    expect(recFactorySearch.counts.applicants).toBe(0);
    expect(recFactorySearch.counts.jobs).toBe(0);

    // Reviewer without canViewCv gets 0 CV matches even on assigned reqSales
    const revCvRes = await executeUniversalSearch(reviewerNoCv, { q: "Kubernetes" });
    expect(revCvRes.counts.cvs).toBe(0);
    const revAppRes = await executeUniversalSearch(reviewerNoCv, { q: "Chinedu" });
    expect(revAppRes.counts.applicants).toBe(1);

    // Per-user search history caps at 10 and supports delete/clear
    for (let i = 1; i <= 12; i++) {
      await saveRecentSearch(scopedRecruiter.userId, `query number ${i}`);
    }
    const hist = await listRecentSearches(scopedRecruiter.userId);
    expect(hist).toHaveLength(10);
    await deleteRecentSearch(scopedRecruiter.userId, hist[0].id);
    expect(await listRecentSearches(scopedRecruiter.userId)).toHaveLength(9);
    await deleteRecentSearch(scopedRecruiter.userId);
    expect(await listRecentSearches(scopedRecruiter.userId)).toHaveLength(0);
    expect(reqFactory.requisitionId).toBeTruthy();
  });

  it("validates AI tool arguments, enforces RBAC scope, audits tool calls, redacts PII, and builds/exports reports", async () => {
    const { admin, scopedRecruiter } = await seedUsers();
    await importCatalogueProfiles({ actorId: admin.userId, actorRole: admin.role });

    const reqSales = await publishAndSubmit(
      "QFL-010",
      "sales-ai",
      "Amaka PrivateName",
      "amaka@example.com",
      "Telecom sales executive with MTN Nigeria accounts.",
      admin
    );
    const reqFactory = await publishAndSubmit(
      "QFL-001",
      "factory-ai",
      "Tunde Secret",
      "tunde@example.com",
      "SMT factory director.",
      admin
    );

    const db = await getDb();
    await db.insert(requisitionAssignments).values({
      id: newId("rass"),
      userId: scopedRecruiter.userId,
      requisitionId: reqSales.requisitionId!,
      accessLevel: "recruiter",
      canViewCv: true,
    });

    // 1. Disallowed tool name -> denied & audited
    const unknownRes = await executeAiTool("drop_database", {}, { session: scopedRecruiter });
    expect(unknownRes.status).toBe("denied");

    // 2. Invalid Zod arguments -> error & audited
    const badArgsRes = await executeAiTool("search_applicants", { limit: 500 }, { session: scopedRecruiter });
    expect(badArgsRes.status).toBe("error");

    // 3. Out-of-scope requisition detail -> denied
    const deniedReq = await executeAiTool(
      "get_requisition_detail",
      { referenceOrId: reqFactory.requisitionId! },
      { session: scopedRecruiter }
    );
    expect(deniedReq.status).toBe("denied");

    // 4. Scoped Recruiter cannot read POS interest stats (no allRequisitionsAccess)
    const deniedPos = await executeAiTool("get_pos_interest_stats", {}, { session: scopedRecruiter });
    expect(deniedPos.status).toBe("denied");

    // 5. Default PII redaction hides applicant name when sending to OpenAI
    const appRes = await executeAiTool("search_applicants", {}, { session: scopedRecruiter });
    expect(appRes.status).toBe("ok");
    const appJson = JSON.stringify(appRes.data);
    expect(appJson).not.toContain("Amaka PrivateName");
    expect(appJson).not.toContain("Tunde Secret");
    expect(appJson).toContain("Candidate QFL-APP-");

    // 6. On-the-fly report creation, snapshot persistence, re-run, CSV export & insights
    const repTool = await executeAiTool(
      "create_report",
      { title: "Q4 Department Applications", reportType: "applications_by_department", chartType: "bar" },
      { session: admin }
    );
    expect(repTool.status).toBe("ok");
    expect(repTool.attachedReportId).toBeTruthy();

    const library = await listSavedReports(admin);
    expect(library).toHaveLength(1);
    const csv = renderReportSpecAsCsv(library[0].specJson);
    expect(csv).toContain("Q4 Department Applications");

    // Shared reports: recruiter can see and read admin's generated report to avoid duplication,
    // but cannot rename or delete another user's shared report.
    const sharedLibraryForRecruiter = await listSavedReports(scopedRecruiter);
    expect(sharedLibraryForRecruiter.map((r) => r.id)).toContain(library[0].id);
    await expect(
      mutateSavedReport(library[0].id, scopedRecruiter, { type: "delete" })
    ).rejects.toMatchObject({ status: 403 });

    await mutateSavedReport(library[0].id, admin, { type: "rename", title: "Renamed Q4 Report" });
    const afterRename = await listSavedReports(admin);
    expect(afterRename[0].title).toBe("Renamed Q4 Report");

    const ins = await generatePlatformInsights(admin, "on_demand");
    expect(ins.insightsJson.length).toBeGreaterThan(0);

    // Every tool call recorded in ai_tool_calls audit table
    const auditedCalls = await db.select().from(aiToolCalls);
    expect(auditedCalls.length).toBeGreaterThanOrEqual(6);
  });

  it("tracks append-only usage ledger with point-in-time pricing and enforces quota hooks on config flag", async () => {
    const { admin, scopedRecruiter } = await seedUsers();

    // Seeded Sol, Terra & 6 Luna models exist in DB
    const models = await listAiModels();
    expect(models.map((m) => m.id)).toEqual(["sol", "terra", "luna"]);

    const sol = (await getAiModelById("sol"))!;
    // Record usage at initial Sol pricing ($2.00/1M in, $10.00/1M out)
    const ev1 = await recordAiUsageEvent({
      userId: scopedRecruiter.userId,
      feature: "chat",
      model: sol,
      promptTokens: 1_000_000,
      completionTokens: 500_000,
      status: "success",
      latencyMs: 420,
    });
    expect(ev1.inputCostUsd).toBeCloseTo(2.0, 6);
    expect(ev1.outputCostUsd).toBeCloseTo(5.0, 6);
    expect(ev1.totalCostUsd).toBeCloseTo(7.0, 6);

    // Admin updates Sol price later -> historical usage row MUST NOT change!
    await updateAiModelConfig({
      id: "sol",
      inputPricePer1mUsd: 3.5,
      outputPricePer1mUsd: 14.0,
      actor: admin,
    });
    const db = await getDb();
    const [storedEv1] = await db.select().from(aiUsageEvents).where(eq(aiUsageEvents.id, ev1.id));
    expect(storedEv1.totalCostUsd).toBeCloseTo(7.0, 6);

    // Non-admin denied from editing models or reading org-wide usage dashboard
    await expect(
      updateAiModelConfig({ id: "sol", enabled: false, actor: scopedRecruiter })
    ).rejects.toMatchObject({ status: 403 });
    await expect(getAdminAiUsageDashboard(scopedRecruiter)).rejects.toMatchObject({ status: 403 });

    // Admin dashboard aggregates accurately
    const dash = await getAdminAiUsageDashboard(admin);
    expect(dash.totals.allTimeTokens).toBe(1_500_000);
    expect(dash.totals.allTimeCostUsd).toBeCloseTo(7.0, 4);

    // Quota hooks: set monthly token limit = 1,600,000 (1,500,000 used = 93.75% -> 80% warning!)
    await upsertAiUserLimit({
      userId: scopedRecruiter.userId,
      monthlyTokenLimit: 1_600_000,
      monthlyCostLimitUsd: null,
      dailyTokenLimit: null,
      allowedModels: null,
      isEnabled: true,
      actor: admin,
    });

    const warnCheck = await checkUsageAllowance(scopedRecruiter.userId, 50_000, "sol");
    expect(warnCheck.allowed).toBe(true);
    expect(warnCheck.warningLevel).toBe("80_percent");
    expect(warnCheck.remaining.monthlyTokens).toBe(100_000);

    // Over 100% with AI_ENFORCE_LIMITS=false -> still allowed (dry-run), warningLevel = 100_percent
    process.env.AI_ENFORCE_LIMITS = "false";
    const dryRunOver = await checkUsageAllowance(scopedRecruiter.userId, 200_000, "sol");
    expect(dryRunOver.allowed).toBe(true);
    expect(dryRunOver.enforced).toBe(false);
    expect(dryRunOver.warningLevel).toBe("100_percent");

    // Flip ONE config flag AI_ENFORCE_LIMITS=true -> blocked cleanly!
    process.env.AI_ENFORCE_LIMITS = "true";
    const enforcedOver = await checkUsageAllowance(scopedRecruiter.userId, 200_000, "sol");
    expect(enforcedOver.allowed).toBe(false);
    expect(enforcedOver.enforced).toBe(true);
    expect(enforcedOver.reason).toContain("100%");
  });

  it("hides unusable navigation, quick commands, and feature flags per role and capability", () => {
    const baseSession: Omit<StaffSession, "role" | "userId" | "email" | "name"> = {
      sessionId: "sess_test",
      canPublish: false,
      canDecide: false,
      canExport: false,
      canViewCv: true,
      canApproveRubric: false,
      allRequisitionsAccess: false,
      canUseIntelligence: true,
      canViewAllIntelligence: false,
      canManageAiModels: false,
      canViewAllAiUsage: false,
      mfaVerified: true,
    };

    const adminSess: StaffSession = {
      ...baseSession,
      userId: "u_admin",
      email: "admin@qfl.test",
      name: "Admin",
      role: "admin",
      canPublish: true,
      canDecide: true,
      canExport: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
      canViewAllIntelligence: true,
      canManageAiModels: true,
      canViewAllAiUsage: true,
    };
    const globalRecruiterSess: StaffSession = {
      ...baseSession,
      userId: "u_rec",
      email: "rec@qfl.test",
      name: "Global Recruiter",
      role: "recruiter",
      canPublish: true,
      canDecide: true,
      canExport: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
    };
    const scopedRecruiterSess: StaffSession = {
      ...globalRecruiterSess,
      userId: "u_srec",
      allRequisitionsAccess: false,
    };
    const hiringManagerSess: StaffSession = {
      ...baseSession,
      userId: "u_hm",
      email: "hm@qfl.test",
      name: "Hiring Manager",
      role: "hiring_manager",
      canDecide: true,
      canApproveRubric: true,
    };
    const reviewerNoAiNoCvSess: StaffSession = {
      ...baseSession,
      userId: "u_rev",
      email: "rev@qfl.test",
      name: "Reviewer",
      role: "reviewer",
      canViewCv: false,
      canUseIntelligence: false,
    };

    // Admin sees everything
    const adminCaps = getAdminCapabilities(adminSess);
    expect(adminCaps.canViewSettings).toBe(true);
    expect(adminCaps.canViewPosInterest).toBe(true);
    expect(adminCaps.canViewPipeline).toBe(true);
    expect(adminCaps.canViewCommunications).toBe(true);
    expect(getPermittedQuickMenu(adminSess, "", 20).items.map((i) => i.id)).toContain("cmd_settings");

    // Global Recruiter does NOT see Settings & Privacy (prevents dead-end "Admin Access Required" screen)
    const recCaps = getAdminCapabilities(globalRecruiterSess);
    expect(recCaps.canViewSettings).toBe(false);
    expect(recCaps.canViewCommunications).toBe(true);
    expect(recCaps.canViewPipeline).toBe(true);
    expect(recCaps.canViewPosInterest).toBe(true);
    expect(recCaps.canEditCatalogue).toBe(true);
    const recMenu = getPermittedQuickMenu(globalRecruiterSess, "", 20).items.map((i) => i.id);
    expect(recMenu).not.toContain("cmd_settings");
    expect(recMenu).toContain("cmd_pos_interest");
    expect(recMenu).toContain("cmd_communications");

    // Scoped Recruiter (no allRequisitionsAccess) does NOT see POS Interest or Settings
    const srecCaps = getAdminCapabilities(scopedRecruiterSess);
    expect(srecCaps.canViewPosInterest).toBe(false);
    expect(srecCaps.canViewSettings).toBe(false);
    expect(getPermittedQuickMenu(scopedRecruiterSess, "", 20).items.map((i) => i.id)).not.toContain("cmd_pos_interest");

    // Hiring Manager does NOT see Settings, Communications, Pipeline, POS Interest, Catalogue edit, or Gate approval
    const hmCaps = getAdminCapabilities(hiringManagerSess);
    expect(hmCaps.canViewSettings).toBe(false);
    expect(hmCaps.canViewCommunications).toBe(false);
    expect(hmCaps.canViewPipeline).toBe(false);
    expect(hmCaps.canViewPosInterest).toBe(false);
    expect(hmCaps.canEditCatalogue).toBe(false);
    expect(hmCaps.canApproveGates).toBe(false);
    expect(hmCaps.canDecide).toBe(true);
    expect(hmCaps.canAddNotes).toBe(true);
    const hmMenu = getPermittedQuickMenu(hiringManagerSess, "", 20).items.map((i) => i.id);
    expect(hmMenu).not.toContain("cmd_settings");
    expect(hmMenu).not.toContain("cmd_communications");
    expect(hmMenu).not.toContain("cmd_audit");
    expect(hmMenu).not.toContain("cmd_pos_interest");
    expect(hmMenu).not.toContain("cmd_create_req");

    // Read-only Reviewer with AI & CV disabled sees none of those features
    const revCaps = getAdminCapabilities(reviewerNoAiNoCvSess);
    expect(revCaps.canDecide).toBe(false);
    expect(revCaps.canAddNotes).toBe(false);
    expect(revCaps.canViewCv).toBe(false);
    expect(revCaps.canUseIntelligence).toBe(false);
    expect(revCaps.canViewSettings).toBe(false);
    const revMenu = getPermittedQuickMenu(reviewerNoAiNoCvSess, "", 20).items.map((i) => i.id);
    expect(revMenu).not.toContain("cmd_intelligence");
    expect(revMenu).not.toContain("cmd_settings");
  });
});
