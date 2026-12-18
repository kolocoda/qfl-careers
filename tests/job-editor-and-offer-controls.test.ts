import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { resetTestDatabase } from "@/db/client";
import { applications, roleProfiles, users } from "@/db/schema";
import { QFL_CATALOGUE_64 } from "@/data/qfl-catalogue-64";
import { importCatalogueProfiles } from "@/services/catalogue-service";
import {
  approveRequisitionGates,
  createRequisitionAndPostingFromProfile,
  getPostingForStaffPreview,
  getPublicPostingBySlug,
  listPublicPostings,
  saveAndApproveRubric,
  transitionPostingState,
  updatePostingQuestions,
} from "@/services/jobs-service";
import {
  createSubmissionAttempt,
  submitApplicationOrInterest,
  uploadAttemptDocument,
} from "@/services/intake-service";
import {
  getApplicationDetailForStaff,
  liftReapplyDisqualification,
  removeApplicantFromOffer,
} from "@/services/application-ops-service";
import { buildMinimalPdfBuffer } from "@/lib/pdf-factory";
import { hashPassword, newId } from "@/lib/crypto";
import type { StaffSession } from "@/lib/auth";

async function seedAdmin(): Promise<StaffSession> {
  const db = await resetTestDatabase();
  const id = newId("usr");
  await db.insert(users).values({
    id,
    email: "admin-test@quantumforgelabs.com",
    name: "Test Super Admin",
    role: "admin",
    passwordHash: hashPassword("StrongTestPass2026!"),
    canPublish: true,
    canDecide: true,
    canExport: true,
    canViewCv: true,
    canApproveRubric: true,
    allRequisitionsAccess: true,
  });
  return {
    sessionId: "sess_test",
    userId: id,
    email: "admin-test@quantumforgelabs.com",
    name: "Test Super Admin",
    role: "admin",
    canPublish: true,
    canDecide: true,
    canExport: true,
    canViewCv: true,
    canApproveRubric: true,
    allRequisitionsAccess: true,
    mfaVerified: true,
  };
}

describe("Job Editor, PDF Enrichment, Preview Mode & Non-Destructive Offer Removal", () => {
  beforeEach(() => {
    process.env.AUTO_RUN_WORKER = "false";
    process.env.CLAMAV_REQUIRED = "false";
  });

  it("enriches all 64 QFL catalogue profiles verbatim from the 264-page PDF", () => {
    expect(QFL_CATALOGUE_64).toHaveLength(64);
    const qfl001 = QFL_CATALOGUE_64.find((p) => p.sourceId === "QFL-001")!;
    expect(qfl001.structuredJd.aboutQfl).toContain("electronics manufacturing operation in Enugu");
    expect(qfl001.structuredJd.responsibilities.length).toBeGreaterThanOrEqual(5);
    const totalBullets = qfl001.structuredJd.responsibilities.reduce((s, r) => s + r.items.length, 0);
    expect(totalBullets).toBeGreaterThanOrEqual(15);
    expect(qfl001.structuredJd.whyJoinQfl).toContain("operating standards");
  });

  it("supports draft Preview Mode for staff, post-approval JD/deadline/rubric/question editing, and non-destructive removal + disqualification", async () => {
    const admin = await seedAdmin();
    await importCatalogueProfiles({ actorId: admin.userId, actorRole: admin.role });

    const db = await (await import("@/db/client")).getDb();
    const [prof] = await db
      .select()
      .from(roleProfiles)
      .where(eq(roleProfiles.sourceId, "QFL-001"))
      .limit(1);

    // 1. Create draft with a future deadline
    const futureClose = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const created = await createRequisitionAndPostingFromProfile({
      profileId: prof.id,
      slug: "head-of-factory-ops-test",
      closesAt: futureClose,
      actor: admin,
    });

    // 2. Public endpoint returns null for unpublished draft; authenticated preview returns full draft!
    expect(await getPublicPostingBySlug(created.slug)).toBeNull();
    const preview = await getPostingForStaffPreview(created.slug, admin);
    expect(preview).not.toBeNull();
    expect(preview?.isPreview).toBe(true);
    expect(preview?.rawState).toBe("draft");
    expect(preview?.content.responsibilities.length).toBeGreaterThanOrEqual(5);

    // 3. Approve gates, publish, and edit JD + questions + deadline + rubric AFTER approval/publish
    await approveRequisitionGates({
      requisitionId: created.requisitionId!,
      gates: ["content", "funding", "pay"],
      actor: admin,
    });
    await transitionPostingState({
      postingId: created.postingId,
      action: "publish",
      closesAt: futureClose,
      actor: admin,
    });

    const rev = await updatePostingQuestions({
      postingId: created.postingId,
      expectedVersionId: created.postingVersionId,
      publishImmediately: true,
      keepApproved: true,
      description: {
        title: "Head of Factory Operations — Enugu Plant",
        overview: "Updated mission-critical overview for QFL Enugu factory launch.",
      },
      questions: [
        { type: "long_text", prompt: "Describe an SMT line you commissioned end to end.", required: true },
        { type: "short_text", prompt: "What is your earliest start date in Enugu?", required: true },
      ],
      actor: admin,
    });
    expect(rev.versionNumber).toBe(2);

    const liveAfterEdit = await getPublicPostingBySlug(created.slug);
    expect(liveAfterEdit?.content.title).toBe("Head of Factory Operations — Enugu Plant");
    expect(liveAfterEdit?.questions).toHaveLength(2);

    // Edit deadline on open listing
    const extendedClose = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await transitionPostingState({
      postingId: created.postingId,
      action: "window",
      closesAt: extendedClose,
      actor: admin,
    });
    const afterWindow = await getPublicPostingBySlug(created.slug);
    expect(new Date(afterWindow!.closesAt!).getTime()).toBeCloseTo(extendedClose.getTime(), -3);

    // Edit & approve rubric twice (before and after approval!)
    const baseCriteria = [
      {
        key: "smt_commissioning",
        name: "SMT commissioning",
        weight: 60,
        evidenceGuide: "Proven line commissioning",
        anchors: { "0": "None", "1": "Low", "2": "Mid", "3": "High", "4": "Benchmark" },
      },
      {
        key: "local_handover",
        name: "Local team handover",
        weight: 40,
        evidenceGuide: "Trained local leads",
        anchors: { "0": "None", "1": "Low", "2": "Mid", "3": "High", "4": "Benchmark" },
      },
    ];
    const rub1 = await saveAndApproveRubric({
      requisitionId: created.requisitionId!,
      mustHaves: [],
      criteria: baseCriteria,
      approve: true,
      actor: admin,
    });
    const rub2 = await saveAndApproveRubric({
      requisitionId: created.requisitionId!,
      mustHaves: [{ key: "exp_10y", label: "10+ years SMT", description: "10 years experience", minYears: 10 }],
      criteria: [
        { ...baseCriteria[0], weight: 50 },
        { ...baseCriteria[1], weight: 50 },
      ],
      approve: true,
      actor: admin,
    });
    expect(rub2.versionNumber).toBe(rub1.versionNumber + 1);
    expect(rub2.status).toBe("approved");

    // 4. Submit an application so we can test all 3 non-destructive removal modes!
    const live = (await getPublicPostingBySlug(created.slug))!;
    const att1 = await createSubmissionAttempt({
      postingId: live.id,
      postingVersionId: live.postingVersionId,
    });
    const doc1 = await uploadAttemptDocument({
      attemptId: att1.attemptId,
      attemptToken: att1.attemptToken,
      buffer: buildMinimalPdfBuffer(["Chuka Eze", "SMT Operations Leader", "Commissioned 3 SMT lines with 99.2% FPY."]),
      filename: "chuka-cv.pdf",
      declaredMime: "application/pdf",
    });
    await submitApplicationOrInterest({
      expectedIntakeType: "application",
      postingId: live.id,
      postingVersionId: live.postingVersionId,
      attemptId: att1.attemptId,
      attemptToken: att1.attemptToken,
      idempotencyKey: newId("idem"),
      documentId: doc1.documentId,
      fullName: "Chuka Eze",
      email: "chuka.eze@example.com",
      phone: "+2348012345678",
      city: "Enugu",
      country: "Nigeria",
      availability: { startDate: "Immediate", canWorkOnSiteEnugu: "yes" },
      shortNote: "Twelve years leading high-volume SMT manufacturing lines and training local teams.",
      answers: {
        [live.questions[0].id]: "Commissioned 3 Hanwha lines with 99.2% FPY.",
        [live.questions[1].id]: "Next month",
      },
      noticeVersion: "2026-12-15-v1",
      noticeAcknowledged: true,
    });

    const [appRow] = await db.select().from(applications).limit(1);
    expect(appRow).toBeTruthy();

    // Paused roles stay visible on the board but are excluded from open-only feeds.
    await transitionPostingState({ postingId: created.postingId, action: "pause", actor: admin });
    const publicList = await listPublicPostings({ intakeType: "application" });
    expect(publicList.items.some((i) => i.slug === created.slug)).toBe(false);
    expect((await db.select().from(applications)).length).toBe(1);

    expect((await listPublicPostings({includePaused: true})).items.find(i => i.slug === created.slug)?.status).toBe("paused");
    await transitionPostingState({ postingId: created.postingId, action: "resume", actor: admin });

    await transitionPostingState({postingId: created.postingId, action: "withdraw", actor: admin});
    expect(await getPublicPostingBySlug(created.slug)).toBeNull();
    expect((await db.select().from(applications)).length).toBe(1);
    await transitionPostingState({postingId: created.postingId, action: "reopen", actor: admin});

    // Mode B: Remove applicant from consideration -> stage = removed, record preserved!
    const remRes = await removeApplicantFromOffer({
      applicationId: appRow.id,
      mode: "remove_consideration",
      reason: "Role requirements shifted to high-speed SMT only",
      actor: admin,
    });
    expect(remRes.toStage).toBe("removed");
    expect(remRes.recordPreserved).toBe(true);

    // Mode C: Disqualify applicant from reapplying -> blocks new submission, record preserved!
    const dqRes = await removeApplicantFromOffer({
      applicationId: appRow.id,
      mode: "disqualify_posting",
      reason: "Fabricated equipment credentials during verification",
      actor: admin,
    });
    expect(dqRes.toStage).toBe("disqualified");
    expect(dqRes.blockId).toBeTruthy();

    const detail = await getApplicationDetailForStaff(appRow.id, admin);
    expect(detail.reapplyBlocks.filter((b) => !b.liftedAt)).toHaveLength(1);

    // Attempt reapplication by same email -> blocked cleanly!
    const att2 = await createSubmissionAttempt({
      postingId: live.id,
      postingVersionId: live.postingVersionId,
    });
    const doc2 = await uploadAttemptDocument({
      attemptId: att2.attemptId,
      attemptToken: att2.attemptToken,
      buffer: buildMinimalPdfBuffer(["Chuka Eze", "Second Attempt CV"]),
      filename: "chuka-cv-2.pdf",
      declaredMime: "application/pdf",
    });
    await expect(
      submitApplicationOrInterest({
        expectedIntakeType: "application",
        postingId: live.id,
        postingVersionId: live.postingVersionId,
        attemptId: att2.attemptId,
        attemptToken: att2.attemptToken,
        idempotencyKey: newId("idem"),
        documentId: doc2.documentId,
        fullName: "Chuka Eze",
        email: "chuka.eze@example.com",
        phone: "+2348012345678",
        city: "Enugu",
        country: "Nigeria",
        availability: { startDate: "Immediate", canWorkOnSiteEnugu: "yes" },
        shortNote: "Reapplying with updated details for the factory leadership position.",
        answers: {
          [live.questions[0].id]: "Commissioned lines.",
          [live.questions[1].id]: "Immediately",
        },
        noticeVersion: "2026-12-15-v1",
        noticeAcknowledged: true,
      })
    ).rejects.toThrow(/unable to accept a new submission/i);

    // Lift disqualification -> audit trail preserved and block marked lifted
    await liftReapplyDisqualification({
      applicationId: appRow.id,
      blockId: dqRes.blockId!,
      reason: "Verification cleared after employer letter received",
      actor: admin,
    });
    const detailAfterLift = await getApplicationDetailForStaff(appRow.id, admin);
    const original = (await getPublicPostingBySlug(created.slug))!;
    const staged = await updatePostingQuestions({
      postingId: created.postingId, actor: admin, stageRevision: true, expectedVersionId: original.postingVersionId,
      questions: [{type: "long_text", prompt: "How did you measure throughput?", required: true}],
    });
    expect((await getPublicPostingBySlug(created.slug))?.postingVersionId).toBe(original.postingVersionId);
    await transitionPostingState({postingId: created.postingId, action: "apply_revision", revisionId: staged.postingVersionId, actor: admin});
    expect((await getPublicPostingBySlug(created.slug))?.postingVersionId).toBe(staged.postingVersionId);

    expect(detailAfterLift.reapplyBlocks.filter((b) => !b.liftedAt)).toHaveLength(0);
    expect((await db.select().from(applications)).length).toBe(1);
  });
});
