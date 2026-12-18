import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, txQuery, withTransaction } from "@/db/client";
import {
  answers,
  applicantReapplyBlocks,
  applications,
  auditLog,
  documents,
  emailMessages,
  evaluations,
  interestInvitations,
  notes,
  outbox,
  overrides,
  postings,
  postingVersions,
  referenceRequests,
  requisitions,
  rubricVersions,
  stageEvents,
  users,
  verificationFindings,
  type RefereeResponsePayload,
} from "@/db/schema";
import { maskSecretTokensInText, newId, normaliseEmail, randomToken, sha256 } from "@/lib/crypto";
import { AuthError, getScopedRequisitionIds, verifyPermission, type StaffSession } from "@/lib/auth";
import { renderEmailTemplate, type EmailTemplateName } from "@/lib/email";
import { escapeCsvCell } from "@/lib/documents";
import { getAppOrigin, formatWatDateTime } from "@/lib/env";
import { DomainError } from "./jobs-service";
import { getUserCvAllowedReqIds } from "./search-service";
import { scheduleLocalWorkerDrain } from "./worker-service";

export const VALID_STAGES = [
  "new",
  "shortlisted",
  "interview",
  "offer",
  "hired",
  "rejected",
  "removed",
  "disqualified",
  "declined",
  "withdrawn",
] as const;
export type ApplicationStage = (typeof VALID_STAGES)[number];

const INTEREST_BLOCKED_STAGES: ApplicationStage[] = ["offer", "hired"];

/**
 * Lists applications scoped strictly to the staff member's permissions and requisition assignments (A10).
 */
export async function listApplicationsForStaff(
  session: StaffSession,
  filters: ApplicationFilters
) {
  return queryInbox(session, filters, false);
}

export interface ApplicationFilters {
  intakeType?: "application" | "interest";
  requisitionId?: string;
  postingId?: string;
  stage?: string;
  tier?: string;
  q?: string;
  minScore?: number;
  maxScore?: number;
  reviewerId?: string;
  futureContact?: "yes";
  needsAttention?: "pending" | "failed" | "manual" | "unscored" | "all";
  sort?: "newest" | "score_desc";
  limit?: number;
  offset?: number;
}

async function queryInbox(session: StaffSession, filters: ApplicationFilters, exporting: boolean) {
  const db = await getDb();
  const scope = await getScopedRequisitionIds(session);
  const a = applications;
  const terms = filters.q?.trim().split(/\s+/).filter(Boolean) ?? [];
  const cvScope = terms.length ? await getUserCvAllowedReqIds(session) : [];
  const cvAccess = cvScope === null ? sql`true` : inArray(a.requisitionId, cvScope);
  // Match literal terms across the candidate's fields, answers and permitted CVs.
  // Keep CV text in the database and never pull other staff members' credentials.
  const keywords = terms.map(term => sql`(
    strpos(lower(concat_ws(' ', ${a.contactSnapshot}->>'fullName', ${a.contactSnapshot}->>'email',
      ${a.contactSnapshot}->>'city', ${a.contactSnapshot}->>'country', ${a.receiptRef},
      ${postingVersions.publicContent}->>'title', ${a.shortNote}, ${a.coverLetter}, ${a.tags}::text)), lower(${term})) > 0
    or exists (select 1 from ${answers} where ${answers.applicationId} = ${a.id}
      and strpos(lower(${answers.answerValue}::text), lower(${term})) > 0)
    or (${cvAccess} and exists (select 1 from ${documents} where ${documents.applicationId} = ${a.id}
      and ${documents.deletedAt} is null and ${documents.scanStatus} = 'clean'
      and strpos(lower(${documents.extractedText}), lower(${term})) > 0))
  )`);
  const where = and(
    eq(a.intakeType, filters.intakeType ?? "application"), isNull(a.deletedAt),
    scope === null ? undefined : inArray(a.requisitionId, scope),
    filters.requisitionId ? eq(a.requisitionId, filters.requisitionId) : undefined,
    filters.postingId ? eq(a.postingId, filters.postingId) : undefined,
    filters.stage ? eq(a.stage, filters.stage) : undefined,
    filters.futureContact === "yes" ? and(eq(a.futureContactConsent, true), sql`${a.stage} <> 'withdrawn'`) : undefined,
    filters.tier ? eq(a.effectiveTier, filters.tier) : undefined,
    filters.reviewerId ? eq(a.assignedReviewerId, filters.reviewerId) : undefined,
    filters.minScore !== undefined ? gte(a.effectiveScore, filters.minScore) : undefined,
    filters.maxScore !== undefined ? lte(a.effectiveScore, filters.maxScore) : undefined,
    ...keywords
  );
  const queues = {
    pending: sql`${a.stage} = 'new' and ${a.firstReviewedAt} is null`,
    failed: sql`${a.flags} @> '["cv_scan_restricted"]'::jsonb`,
    manual: sql`(${a.aiOptOut} or ${a.effectiveTier} in ('manual_only','needs_review'))`,
    unscored: isNull(a.effectiveScore),
  };
  const queue = filters.needsAttention ?? "all";
  const versionJoin = eq(a.postingVersionId, postingVersions.id);
  const [queueCounts] = await db.select({
    all: sql<number>`count(*)::int`,
    pending: sql<number>`count(*) filter (where ${queues.pending})::int`,
    failed: sql<number>`count(*) filter (where ${queues.failed})::int`,
    manual: sql<number>`count(*) filter (where ${queues.manual})::int`,
    unscored: sql<number>`count(*) filter (where ${queues.unscored})::int`,
  }).from(a).innerJoin(postingVersions, versionJoin).where(where);

  // Each role has its own rubric. An unscored application is never a zero.
  const rank = filters.requisitionId && filters.sort !== "newest";
  const query = db.select({
    app: a, slug: postings.slug, title: sql<string>`${postingVersions.publicContent}->>'title'`,
    reference: requisitions.reference, reviewerName: users.name,
  }).from(a)
    .innerJoin(postings, eq(a.postingId, postings.id))
    .innerJoin(postingVersions, versionJoin)
    .leftJoin(requisitions, eq(a.requisitionId, requisitions.id))
    .leftJoin(users, eq(a.assignedReviewerId, users.id))
    .where(and(where, queue === "all" ? undefined : queues[queue]))
    .orderBy(...(rank
      ? [sql`${a.effectiveScore} desc nulls last`, asc(a.createdAt), asc(a.id)]
      : [desc(a.createdAt), asc(a.id)]));
  const rows = exporting
    ? await query
    : await query.limit(Math.min(100, Math.max(1, filters.limit ?? 25))).offset(Math.max(0, filters.offset ?? 0));

  const total = queueCounts[queue];
  const items = rows.map(({ app, slug, title, reference, reviewerName }) => ({
    id: app.id,
    receiptRef: app.receiptRef,
    intakeType: app.intakeType,
    candidateName: app.contactSnapshot.fullName,
    candidateEmail: app.contactSnapshot.email,
    candidateCity: app.contactSnapshot.city,
    candidateCountry: app.contactSnapshot.country,
    postingId: app.postingId,
    postingSlug: slug,
    postingTitle: title,
    requisitionId: app.requisitionId,
    requisitionRef: reference,
    stage: app.stage,
    tags: app.tags,
    assignedReviewerId: app.assignedReviewerId,
    assignedReviewerName: reviewerName,
    aiOptOut: app.aiOptOut,
    effectiveScore: app.effectiveScore,
    effectiveTier: app.effectiveTier,
    overrideScore: app.overrideScore,
    flags: app.flags,
    version: app.version,
    firstReviewedAt: app.firstReviewedAt?.toISOString() ?? null,
    createdAt: app.createdAt.toISOString(),
  }));

  return { items, total, queueCounts };
}

export async function getApplicationDetailForStaff(applicationId: string, session: StaffSession) {
  const db = await getDb();
  const rows = await db
    .select({
      app: applications,
      posting: postings,
      version: postingVersions,
      req: requisitions,
    })
    .from(applications)
    .innerJoin(postings, eq(applications.postingId, postings.id))
    .innerJoin(postingVersions, eq(applications.postingVersionId, postingVersions.id))
    .leftJoin(requisitions, eq(applications.requisitionId, requisitions.id))
    .where(and(eq(applications.id, applicationId), isNull(applications.deletedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  const { assignmentCvAllowed } = await verifyPermission(
    session,
    { requisitionId: row.app.requisitionId },
    "application:read"
  );

  const [ansRows, docRows, evalRows, ovrRows, noteRows, stageRows, refRows, verRows, mailRows, rubRows] =
    await Promise.all([
      db.select().from(answers).where(eq(answers.applicationId, applicationId)),
      db
        .select()
        .from(documents)
        .where(and(eq(documents.applicationId, applicationId), isNull(documents.deletedAt))),
      db
        .select()
        .from(evaluations)
        .where(eq(evaluations.applicationId, applicationId))
        .orderBy(desc(evaluations.createdAt)),
      db
        .select({ override: overrides, actorName: users.name })
        .from(overrides)
        .leftJoin(users, eq(overrides.actorId, users.id))
        .where(eq(overrides.applicationId, applicationId))
        .orderBy(desc(overrides.createdAt)),
      db
        .select({ note: notes, actorName: users.name })
        .from(notes)
        .leftJoin(users, eq(notes.actorId, users.id))
        .where(eq(notes.applicationId, applicationId))
        .orderBy(desc(notes.createdAt)),
      db
        .select({ event: stageEvents, actorName: users.name })
        .from(stageEvents)
        .leftJoin(users, eq(stageEvents.actorId, users.id))
        .where(eq(stageEvents.applicationId, applicationId))
        .orderBy(desc(stageEvents.createdAt)),
      db.select().from(referenceRequests).where(eq(referenceRequests.applicationId, applicationId)),
      db.select().from(verificationFindings).where(eq(verificationFindings.applicationId, applicationId)),
      db
        .select({
          id: emailMessages.id,
          templateName: emailMessages.templateName,
          subject: emailMessages.subject,
          status: emailMessages.status,
          createdAt: emailMessages.createdAt,
        })
        .from(emailMessages)
        .where(eq(emailMessages.applicationId, applicationId))
        .orderBy(desc(emailMessages.createdAt)),
      row.req?.activeRubricVersionId
        ? db.select().from(rubricVersions).where(eq(rubricVersions.id, row.req.activeRubricVersionId)).limit(1)
        : Promise.resolve([]),
    ]);

  const doc = docRows[0] ?? null;
  const normEmail = normaliseEmail(row.app.contactSnapshot.email || "");
  const blockRows = await db
    .select({ block: applicantReapplyBlocks, actorName: users.name })
    .from(applicantReapplyBlocks)
    .leftJoin(users, eq(applicantReapplyBlocks.blockedBy, users.id))
    .where(
      or(
        eq(applicantReapplyBlocks.sourceApplicationId, applicationId),
        eq(applicantReapplyBlocks.emailNormalised, normEmail)
      )
    )
    .orderBy(desc(applicantReapplyBlocks.blockedAt));

  return {
    application: row.app,
    posting: {
      id: row.posting.id,
      slug: row.posting.slug,
      intakeType: row.posting.intakeType,
      state: row.posting.state,
      versionNumber: row.version.versionNumber,
      title: row.version.publicContent.title,
      department: row.version.publicContent.department,
    },
    requisition: row.req,
    activeRubric: rubRows[0] ?? null,
    answers: ansRows,
    document: doc
      ? {
          id: doc.id,
          originalFilename: doc.originalFilename,
          detectedMime: doc.detectedMime,
          sizeBytes: doc.sizeBytes,
          scanStatus: doc.scanStatus,
          scanNote: doc.scanNote,
          extractionQuality: doc.extractionQuality,
          parsedProfile: doc.scanStatus === "clean" ? doc.parsedProfile : null,
          extractedText: doc.scanStatus === "clean" && assignmentCvAllowed ? doc.extractedText : null,
          canDownload: doc.scanStatus === "clean" && assignmentCvAllowed,
        }
      : null,
    evaluations: evalRows,
    overrides: ovrRows.map((o) => ({ ...o.override, actorName: o.actorName || "Staff" })),
    // Reviewers cannot view private notes if restricted; all assigned non-reviewers + reviewers within scope see review notes
    notes: noteRows.map((n) => ({ ...n.note, actorName: n.actorName || "Staff" })),
    stageHistory: stageRows.map((s) => ({ ...s.event, actorName: s.actorName || "Staff" })),
    references: refRows.map((r) => ({
      ...r,
      tokenHash: undefined, // never expose token hash
    })),
    verifications: verRows,
    emails: mailRows,
    reapplyBlocks: blockRows.map((b) => ({
      ...b.block,
      blockedByName: b.actorName || "Staff",
    })),
  };
}

/**
 * Authoritative stage transition service enforcing:
 * - Global lock ordering: requisitions FOR UPDATE -> applications FOR UPDATE (EGM #9)
 * - Atomic conditional headcount increment on 'hired' (A15)
 * - Interest records blocked from offer/hired (A08)
 * - Rejection records reviewer+reason, suppresses incompatible queued emails, NEVER auto-sends rejection (A17)
 */
export async function transitionApplicationStage(input: {
  applicationId: string;
  toStage: ApplicationStage;
  reason?: string;
  recommendation?: string;
  expectedVersion?: number;
  actor: StaffSession;
}) {
  // Check permissions BEFORE opening the transaction to prevent pg.Pool exhaustion deadlocks
  const preDb = await getDb();
  const preRows = await preDb
    .select({ requisitionId: applications.requisitionId })
    .from(applications)
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  if (!preRows[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: preRows[0].requisitionId },
    "application:stage"
  );

  return withTransaction(async (tx) => {
    // Peek requisitionId first to preserve consistent lock ordering: requisitions -> applications
    const peek = await tx
      .select({ requisitionId: applications.requisitionId })
      .from(applications)
      .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
      .limit(1);
    if (!peek[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

    // 1. Lock requisition first (if present)
    if (peek[0].requisitionId) {
      await txQuery(tx, sql`SELECT id FROM requisitions WHERE id = ${peek[0].requisitionId} FOR UPDATE`);
    }

    // 2. Lock application row FOR UPDATE
    const lockedApps = await txQuery<{
      id: string;
      stage: string;
      intake_type: string;
      requisition_id: string | null;
      version: number;
      first_reviewed_at: string | null;
      deleted_at: string | null;
    }>(
      tx,
      sql`SELECT id, stage, intake_type, requisition_id, version, first_reviewed_at, deleted_at
          FROM applications WHERE id = ${input.applicationId} FOR UPDATE`
    );
    const app = lockedApps[0];
    if (!app || app.deleted_at) {
      throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");
    }

    if (input.expectedVersion !== undefined && app.version !== input.expectedVersion) {
      throw new DomainError(
        409,
        "VERSION_CONFLICT",
        "This application was updated by another team member. Refresh and try again."
      );
    }

    if (app.intake_type === "interest" && INTEREST_BLOCKED_STAGES.includes(input.toStage)) {
      throw new DomainError(
        422,
        "INTEREST_STAGE_FORBIDDEN",
        "Expressions of interest cannot enter Offer or Hired stages. Invite the candidate to apply to a funded requisition instead."
      );
    }

    if (
      (input.toStage === "rejected" || input.toStage === "removed" || input.toStage === "disqualified") &&
      !input.reason?.trim()
    ) {
      throw new DomainError(
        422,
        "REASON_REQUIRED",
        `A decision reason is required when moving an application to ${input.toStage}.`
      );
    }

    const fromStage = app.stage as ApplicationStage;
    const toStage = input.toStage;

    // 3. Atomic headcount enforcement (A15)
    if (toStage === "hired" && fromStage !== "hired") {
      if (!app.requisition_id) {
        throw new DomainError(422, "NO_REQUISITION", "Cannot hire without a linked requisition.");
      }
      const inc = await txQuery<{ id: string; headcount_filled: number; headcount_target: number }>(
        tx,
        sql`UPDATE requisitions
            SET headcount_filled = headcount_filled + 1, version = version + 1, updated_at = NOW()
            WHERE id = ${app.requisition_id} AND headcount_filled < headcount_target
            RETURNING id, headcount_filled, headcount_target`
      );
      if (inc.length === 0) {
        throw new DomainError(
          409,
          "HEADCOUNT_REACHED",
          "All approved positions for this requisition are already filled. Increase approved headcount before recording another hire."
        );
      }
      if (inc[0].headcount_filled >= inc[0].headcount_target) {
        await tx
          .update(requisitions)
          .set({ status: "filled", updatedAt: new Date() })
          .where(eq(requisitions.id, app.requisition_id));
      }
    } else if (fromStage === "hired" && toStage !== "hired" && app.requisition_id) {
      if (!input.reason?.trim()) {
        throw new DomainError(422, "REASON_REQUIRED", "A reason is required to reverse a Hired decision.");
      }
      await txQuery(
        tx,
        sql`UPDATE requisitions
            SET headcount_filled = GREATEST(0, headcount_filled - 1), status = 'open', version = version + 1, updated_at = NOW()
            WHERE id = ${app.requisition_id}`
      );
    }

    const now = new Date();
    await tx
      .update(applications)
      .set({
        stage: toStage,
        firstReviewedBy: app.first_reviewed_at ? undefined : input.actor.userId,
        firstReviewedAt: app.first_reviewed_at ? undefined : now,
        version: app.version + 1,
        updatedAt: now,
      })
      .where(eq(applications.id, app.id));

    await tx.insert(stageEvents).values({
      id: newId("stg"),
      applicationId: app.id,
      actorId: input.actor.userId,
      fromStage,
      toStage,
      reason: input.reason?.trim() || null,
      recommendation: input.recommendation?.trim() || null,
    });

    // A17: Suppress pending incompatible queued messages on rejection/removal/disqualification/withdrawal; NEVER send rejection email automatically
    if (
      toStage === "rejected" ||
      toStage === "removed" ||
      toStage === "disqualified" ||
      toStage === "declined" ||
      toStage === "withdrawn"
    ) {
      await tx
        .update(emailMessages)
        .set({
          status: "suppressed",
          errorMessage: `Suppressed automatically when stage moved to ${toStage}.`,
          updatedAt: now,
        })
        .where(
          and(
            eq(emailMessages.applicationId, app.id),
            eq(emailMessages.status, "queued"),
            inArray(emailMessages.templateName, ["shortlist_update", "interview_invite"])
          )
        );
    }

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "application:stage_change",
      entityType: "application",
      entityId: app.id,
      metadata: { fromStage, toStage, reason: input.reason ?? null },
    });

    return { id: app.id, fromStage, toStage, version: app.version + 1 };
  });
}

/**
 * Non-destructive applicant removal & disqualification workflow.
 * Preserves the full applicant record, suppresses queued interview/offer emails,
 * transitions the stage, and optionally records a per-posting or platform-wide reapply block.
 */
export async function removeApplicantFromOffer(input: {
  applicationId: string;
  mode: "remove_consideration" | "disqualify_posting" | "disqualify_global";
  reason: string;
  actor: StaffSession;
}) {
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new DomainError(422, "REASON_REQUIRED", "Provide a clear reason (at least 3 characters).");
  }

  const preDb = await getDb();
  const preRows = await preDb
    .select()
    .from(applications)
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  const preApp = preRows[0];
  if (!preApp) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: preApp.requisitionId },
    input.mode === "remove_consideration" ? "application:remove_from_offer" : "application:disqualify"
  );

  const toStage: ApplicationStage = input.mode === "remove_consideration" ? "removed" : "disqualified";
  const stageRes = await transitionApplicationStage({
    applicationId: input.applicationId,
    toStage,
    reason,
    actor: input.actor,
  });

  const db = await getDb();
  const flagToAdd = input.mode === "remove_consideration" ? "removed_from_offer" : "disqualified_reapply_blocked";
  const nextFlags = Array.from(new Set([...(preApp.flags || []), flagToAdd]));
  await db
    .update(applications)
    .set({ flags: nextFlags, updatedAt: new Date() })
    .where(eq(applications.id, preApp.id));

  let blockId: string | null = null;
  if (input.mode === "disqualify_posting" || input.mode === "disqualify_global") {
    const scope = input.mode === "disqualify_global" ? "global" : "posting";
    const normEmail = normaliseEmail(preApp.contactSnapshot.email || "");
    const normPhone = (preApp.contactSnapshot.phone || "").replace(/\D/g, "") || null;
    blockId = newId("blk");
    await db.insert(applicantReapplyBlocks).values({
      id: blockId,
      emailNormalised: normEmail,
      phoneNormalised: normPhone,
      scope,
      postingId: scope === "posting" ? preApp.postingId : null,
      requisitionId: scope === "posting" ? preApp.requisitionId : null,
      sourceApplicationId: preApp.id,
      reason,
      blockedBy: input.actor.userId,
    });
    await db.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: `application:disqualify_${scope}`,
      entityType: "application",
      entityId: preApp.id,
      metadata: { blockId, scope, postingId: preApp.postingId, reason },
    });
  }

  return {
    ...stageRes,
    mode: input.mode,
    blockId,
    recordPreserved: true,
  };
}

export async function liftReapplyDisqualification(input: {
  applicationId: string;
  blockId: string;
  reason: string;
  actor: StaffSession;
}) {
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new DomainError(422, "REASON_REQUIRED", "Provide a reason for lifting the disqualification.");
  }

  const db = await getDb();
  const appRows = await db
    .select({ requisitionId: applications.requisitionId })
    .from(applications)
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  if (!appRows[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: appRows[0].requisitionId },
    "application:lift_disqualification"
  );

  const now = new Date();
  const updated = await db
    .update(applicantReapplyBlocks)
    .set({
      liftedBy: input.actor.userId,
      liftedAt: now,
      liftReason: reason,
    })
    .where(and(eq(applicantReapplyBlocks.id, input.blockId), isNull(applicantReapplyBlocks.liftedAt)))
    .returning();

  if (!updated[0]) {
    throw new DomainError(404, "BLOCK_NOT_FOUND", "Active disqualification record not found.");
  }

  await db.insert(auditLog).values({
    id: newId("aud"),
    actorId: input.actor.userId,
    actorRole: input.actor.role,
    action: "application:lift_disqualification",
    entityType: "application",
    entityId: input.applicationId,
    metadata: { blockId: input.blockId, reason },
  });

  return { block: updated[0] };
}

export async function recordHumanOverride(input: {
  applicationId: string;
  newScore: number;
  newTier: "strong_fit" | "potential_fit" | "weak_fit" | "needs_review";
  reason: string;
  actor: StaffSession;
}) {
  if (!input.reason.trim()) {
    throw new DomainError(422, "REASON_REQUIRED", "A reason is required for a human score override.");
  }
  const score = Math.max(0, Math.min(100, Math.round(input.newScore)));

  const preDb = await getDb();
  const preApp = await preDb
    .select({ requisitionId: applications.requisitionId })
    .from(applications)
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  if (!preApp[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: preApp[0].requisitionId },
    "application:override"
  );

  return withTransaction(async (tx) => {
    const rows = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
      .limit(1);
    const app = rows[0];
    if (!app) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

    const ovrId = newId("ovr");
    await tx.insert(overrides).values({
      id: ovrId,
      applicationId: app.id,
      linkedEvaluationId: app.currentEvaluationId,
      actorId: input.actor.userId,
      priorScore: app.effectiveScore,
      newScore: score,
      priorTier: app.effectiveTier,
      newTier: input.newTier,
      reason: input.reason.trim(),
    });

    const now = new Date();
    await tx
      .update(applications)
      .set({
        overrideScore: score,
        overrideTier: input.newTier,
        effectiveScore: score,
        effectiveTier: input.newTier,
        firstReviewedBy: app.firstReviewedBy ?? input.actor.userId,
        firstReviewedAt: app.firstReviewedAt ?? now,
        version: app.version + 1,
        updatedAt: now,
      })
      .where(eq(applications.id, app.id));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "application:override_score",
      entityType: "application",
      entityId: app.id,
      metadata: { priorScore: app.effectiveScore, newScore: score, newTier: input.newTier },
    });

    return { id: ovrId, effectiveScore: score, effectiveTier: input.newTier };
  });
}

export async function addApplicationNote(input: {
  applicationId: string;
  body: string;
  category?: "review" | "interview" | "correction" | "general";
  actor: StaffSession;
}) {
  if (!input.body.trim()) throw new DomainError(422, "EMPTY_NOTE", "Note cannot be empty.");
  if (input.actor.role === "reviewer") {
    throw new AuthError(403, "FORBIDDEN", "Reviewers have read-only access and cannot add notes.");
  }

  const preDb = await getDb();
  const preApp = await preDb
    .select({ requisitionId: applications.requisitionId })
    .from(applications)
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  if (!preApp[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(input.actor, { requisitionId: preApp[0].requisitionId }, "application:note");

  return withTransaction(async (tx) => {
    const rows = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
      .limit(1);
    const app = rows[0];
    if (!app) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

    const noteId = newId("note");
    const now = new Date();
    await tx.insert(notes).values({
      id: noteId,
      applicationId: app.id,
      actorId: input.actor.userId,
      category: input.category || "review",
      body: input.body.trim(),
    });

    if (!app.firstReviewedAt) {
      await tx
        .update(applications)
        .set({ firstReviewedBy: input.actor.userId, firstReviewedAt: now, updatedAt: now })
        .where(eq(applications.id, app.id));
    }

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "application:add_note",
      entityType: "application",
      entityId: app.id,
      metadata: { category: input.category || "review" },
    });

    return { id: noteId };
  });
}

export async function queueEvaluationRerun(input: {
  applicationId: string;
  simulateUnsupportedQuote?: boolean;
  actor: StaffSession;
}) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  const app = rows[0];
  if (!app) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: app.requisitionId },
    "application:rerun"
  );

  // Enforce ai_opt_out strictly (EGM #5)
  if (app.aiOptOut) {
    throw new DomainError(
      409,
      "AI_OPT_OUT_ENFORCED",
      "This candidate opted out of automated AI screening. Manual human review is required."
    );
  }

  const obxId = newId("obx");
  await withTransaction(async (tx) => {
    await tx.insert(outbox).values({
      id: obxId,
      operationKey: `eval_rerun:${app.id}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      topic: "evaluate_application",
      payload: {
        applicationId: app.id,
        requestedBy: input.actor.userId,
        simulateUnsupportedQuote: Boolean(input.simulateUnsupportedQuote),
      },
      status: "pending",
      dueAt: new Date(),
    });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "application:rerun_evaluation",
      entityType: "application",
      entityId: app.id,
      metadata: { outboxId: obxId },
    });
  });

  scheduleLocalWorkerDrain();
  return { outboxId: obxId, status: "queued" };
}

export async function queueStaffCandidateEmail(input: {
  applicationId: string;
  templateName: Extract<EmailTemplateName, "shortlist_update" | "interview_invite" | "rejection_notice">;
  customMessage: string;
  confirmSend: boolean;
  actor: StaffSession;
}) {
  const db = await getDb();
  const rows = await db
    .select({ app: applications, ver: postingVersions })
    .from(applications)
    .innerJoin(postingVersions, eq(applications.postingVersionId, postingVersions.id))
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: row.app.requisitionId },
    "application:email"
  );

  const rendered = renderEmailTemplate(input.templateName, {
    candidateName: row.app.contactSnapshot.fullName,
    role: row.ver.publicContent.title,
    reference: row.app.receiptRef,
    customMessage: input.customMessage.trim(),
  });

  if (!input.confirmSend) {
    return {
      previewOnly: true,
      recipientEmail: row.app.contactSnapshot.email,
      subject: rendered.subject,
      textBody: maskSecretTokensInText(rendered.textBody),
      templateVersion: rendered.templateVersion,
    };
  }

  const emailId = newId("mail");
  const deliveryKey = `staff:${row.app.id}:${input.templateName}:${Date.now()}`;
  await withTransaction(async (tx) => {
    await tx.insert(emailMessages).values({
      id: emailId,
      deliveryKey,
      applicationId: row.app.id,
      recipientEmail: row.app.contactSnapshot.email.toLowerCase(),
      recipientName: row.app.contactSnapshot.fullName,
      templateName: rendered.templateName,
      templateVersion: rendered.templateVersion,
      subject: rendered.subject,
      htmlBody: rendered.htmlBody,
      textBody: rendered.textBody,
      variables: rendered.variables,
      status: "queued",
      sentBy: input.actor.userId,
    });

    await tx.insert(outbox).values({
      id: newId("obx"),
      operationKey: `email:${deliveryKey}`,
      topic: "send_email",
      payload: { emailMessageId: emailId },
      status: "pending",
      dueAt: new Date(),
    });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "application:send_email",
      entityType: "application",
      entityId: row.app.id,
      metadata: { templateName: input.templateName, emailId },
    });
  });

  scheduleLocalWorkerDrain();
  return { previewOnly: false, emailId, status: "queued" };
}

/**
 * Invites an Expression of Interest registrant to apply to a linked funded opening (PRD 7.3 & A08).
 * Preserves the original interest record and prevents duplicate invitations.
 */
export async function inviteInterestRegistrant(input: {
  interestApplicationId: string;
  targetPostingId: string;
  actor: StaffSession;
}) {
  const db = await getDb();
  const intRows = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, input.interestApplicationId), eq(applications.intakeType, "interest"), isNull(applications.deletedAt)))
    .limit(1);
  const interest = intRows[0];
  if (!interest) throw new DomainError(404, "INTEREST_NOT_FOUND", "Interest record not found.");

  const postRows = await db
    .select({ posting: postings, ver: postingVersions })
    .from(postings)
    .innerJoin(postingVersions, eq(postings.currentVersionId, postingVersions.id))
    .where(and(eq(postings.id, input.targetPostingId), eq(postings.intakeType, "application")))
    .limit(1);
  const target = postRows[0];
  if (!target || target.posting.state !== "open") {
    throw new DomainError(422, "TARGET_NOT_OPEN", "Target requisition posting must be an open employment vacancy.");
  }

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: target.posting.requisitionId },
    "interest:invite"
  );

  const rawToken = randomToken(32);
  const inviteId = newId("inv");
  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  const applyUrl = `${getAppOrigin()}/jobs/${target.posting.slug}/apply?invite=${rawToken}`;

  const rendered = renderEmailTemplate("pos_funded_invite", {
    candidateName: interest.contactSnapshot.fullName,
    role: target.ver.publicContent.title,
    applyUrl,
  });

  await withTransaction(async (tx) => {
    const inserted = await tx
      .insert(interestInvitations)
      .values({
        id: inviteId,
        interestApplicationId: interest.id,
        targetPostingId: target.posting.id,
        tokenHash: sha256(rawToken),
        invitedBy: input.actor.userId,
        status: "sent",
        expiresAt,
      })
      .onConflictDoNothing()
      .returning();

    if (inserted.length === 0) {
      throw new DomainError(409, "ALREADY_INVITED", "This registrant has already been invited to apply for this opening.");
    }

    const emailId = newId("mail");
    const deliveryKey = `pos_invite:${interest.id}:${target.posting.id}`;
    await tx.insert(emailMessages).values({
      id: emailId,
      deliveryKey,
      applicationId: interest.id,
      recipientEmail: interest.contactSnapshot.email.toLowerCase(),
      recipientName: interest.contactSnapshot.fullName,
      templateName: rendered.templateName,
      templateVersion: rendered.templateVersion,
      subject: rendered.subject,
      htmlBody: rendered.htmlBody,
      textBody: rendered.textBody,
      variables: rendered.variables,
      status: "queued",
      sentBy: input.actor.userId,
    });

    await tx.insert(outbox).values({
      id: newId("obx"),
      operationKey: `email:${deliveryKey}`,
      topic: "send_email",
      payload: { emailMessageId: emailId },
      status: "pending",
      dueAt: new Date(),
    });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "interest:invite_to_apply",
      entityType: "application",
      entityId: interest.id,
      metadata: { targetPostingId: target.posting.id, inviteId },
    });
  });

  scheduleLocalWorkerDrain();
  return { inviteId, inviteToken: rawToken, applyUrl };
}

/**
 * Permission-based single-use referee workflow (PRD 9.2 & A14).
 */
export async function sendReferenceRequest(input: {
  applicationId: string;
  refereeId?: string;
  refereeName?: string;
  refereeRelationship?: string;
  refereeEmail?: string;
  candidatePermissionConfirmed: boolean;
  actor: StaffSession;
}) {
  if (!input.candidatePermissionConfirmed) {
    throw new DomainError(
      422,
      "PERMISSION_REQUIRED",
      "Confirm candidate permission before contacting a referee."
    );
  }

  const db = await getDb();
  const rows = await db
    .select({ app: applications, ver: postingVersions })
    .from(applications)
    .innerJoin(postingVersions, eq(applications.postingVersionId, postingVersions.id))
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");

  await verifyPermission(
    input.actor,
    { requireDecide: true, requisitionId: row.app.requisitionId },
    "application:request_reference"
  );

  const rawToken = randomToken(32);
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const referenceUrl = `${getAppOrigin()}/reference/${rawToken}`;

  let refId = input.refereeId;
  let targetName = input.refereeName?.trim() || "";
  let targetEmail = input.refereeEmail?.trim().toLowerCase() || "";
  let targetRel = input.refereeRelationship?.trim() || "Professional referee";

  await withTransaction(async (tx) => {
    if (refId) {
      const existing = await tx
        .select()
        .from(referenceRequests)
        .where(and(eq(referenceRequests.id, refId), eq(referenceRequests.applicationId, row.app.id)))
        .limit(1);
      if (!existing[0]) throw new DomainError(404, "REFEREE_NOT_FOUND", "Referee not found.");
      if (existing[0].status === "sent" || existing[0].status === "completed") {
        throw new DomainError(409, "REFERENCE_ALREADY_SENT", "A reference request has already been sent to this referee.");
      }
      targetName = existing[0].refereeName;
      targetEmail = existing[0].refereeEmail;
      targetRel = existing[0].refereeRelationship;

      await tx
        .update(referenceRequests)
        .set({
          candidatePermissionConfirmed: true,
          tokenHash,
          status: "sent",
          sentBy: input.actor.userId,
          sentAt: new Date(),
          expiresAt,
        })
        .where(eq(referenceRequests.id, refId));
    } else {
      if (!targetName || !targetEmail) {
        throw new DomainError(422, "REFEREE_DETAILS_REQUIRED", "Referee name and email are required.");
      }
      refId = newId("ref");
      await tx.insert(referenceRequests).values({
        id: refId,
        applicationId: row.app.id,
        refereeName: targetName,
        refereeRelationship: targetRel,
        refereeEmail: targetEmail,
        candidatePermissionConfirmed: true,
        tokenHash,
        status: "sent",
        sentBy: input.actor.userId,
        sentAt: new Date(),
        expiresAt,
      });
    }

    const rendered = renderEmailTemplate("reference_request", {
      refereeName: targetName,
      candidateName: row.app.contactSnapshot.fullName,
      role: row.ver.publicContent.title,
      expiresAt: formatWatDateTime(expiresAt),
      referenceUrl,
    });

    const emailId = newId("mail");
    const deliveryKey = `ref:${refId}`;
    await tx.insert(emailMessages).values({
      id: emailId,
      deliveryKey,
      applicationId: row.app.id,
      recipientEmail: targetEmail,
      recipientName: targetName,
      templateName: rendered.templateName,
      templateVersion: rendered.templateVersion,
      subject: rendered.subject,
      htmlBody: rendered.htmlBody,
      textBody: rendered.textBody,
      variables: rendered.variables,
      status: "queued",
      sentBy: input.actor.userId,
    });

    await tx.insert(outbox).values({
      id: newId("obx"),
      operationKey: `email:${deliveryKey}`,
      topic: "send_email",
      payload: { emailMessageId: emailId },
      status: "pending",
      dueAt: new Date(),
    });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "reference:send_request",
      entityType: "reference_request",
      entityId: refId,
      metadata: { applicationId: row.app.id },
    });
  });

  scheduleLocalWorkerDrain();
  return { referenceRequestId: refId, token: rawToken, referenceUrl, expiresAt: expiresAt.toISOString() };
}

/**
 * Strictly READ-ONLY resolution of a referee link (EGM #11: email scanners auto-GET links!).
 * Returns ONLY minimal candidate name + role title (never CV, scores, or internal notes).
 */
export async function getRefereeQuestionnaire(token: string) {
  const db = await getDb();
  const tokenHash = sha256(token);
  const rows = await db
    .select({
      ref: referenceRequests,
      app: applications,
      ver: postingVersions,
    })
    .from(referenceRequests)
    .innerJoin(applications, eq(referenceRequests.applicationId, applications.id))
    .innerJoin(postingVersions, eq(applications.postingVersionId, postingVersions.id))
    .where(eq(referenceRequests.tokenHash, tokenHash))
    .limit(1);

  const row = rows[0];
  if (!row || row.app.deletedAt) return null;
  if (row.ref.status !== "sent" || (row.ref.expiresAt && row.ref.expiresAt <= new Date())) {
    return {
      valid: false as const,
      status: row.ref.status === "sent" ? "expired" : row.ref.status,
    };
  }

  return {
    valid: true as const,
    refereeName: row.ref.refereeName,
    refereeRelationship: row.ref.refereeRelationship,
    candidateName: row.app.contactSnapshot.fullName,
    roleTitle: row.ver.publicContent.title,
    expiresAt: row.ref.expiresAt?.toISOString() ?? null,
  };
}

/**
 * Atomically consumes a single-use referee token inside FOR UPDATE tx (A14).
 */
export async function submitRefereeResponse(token: string, payload: RefereeResponsePayload) {
  const tokenHash = sha256(token);

  return withTransaction(async (tx) => {
    const locked = await txQuery<{
      id: string;
      application_id: string;
      status: string;
      expires_at: string | null;
    }>(
      tx,
      sql`SELECT id, application_id, status, expires_at FROM reference_requests WHERE token_hash = ${tokenHash} FOR UPDATE`
    );
    const ref = locked[0];
    if (!ref) throw new DomainError(404, "INVALID_TOKEN", "Reference link is invalid.");
    if (ref.status !== "sent") {
      throw new DomainError(409, "TOKEN_ALREADY_USED", "This reference link has already been used or revoked.");
    }
    if (ref.expires_at && new Date(ref.expires_at) <= new Date()) {
      await tx.update(referenceRequests).set({ status: "expired" }).where(eq(referenceRequests.id, ref.id));
      throw new DomainError(410, "TOKEN_EXPIRED", "This reference link has expired.");
    }

    const nextStatus = payload.declined ? "declined" : "completed";
    const aiSummary = payload.declined
      ? `Referee declined to provide a reference (${payload.declineReason || "no reason given"}). Neutral finding.`
      : `Reference completed (${payload.relationshipConfirmed || "relationship confirmed"}, ${payload.workedTogetherDates || "dates noted"}). Rehire indication: ${payload.wouldRehire || "not specified"}.`;

    await tx
      .update(referenceRequests)
      .set({
        status: nextStatus,
        response: payload,
        aiSummary,
        respondedAt: new Date(),
      })
      .where(eq(referenceRequests.id, ref.id));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: null,
      actorRole: "referee",
      action: payload.declined ? "reference:declined" : "reference:completed",
      entityType: "reference_request",
      entityId: ref.id,
      metadata: { applicationId: ref.application_id },
    });

    return { status: nextStatus };
  });
}

/**
 * Bulk operations (assign, tag, stage change) with fail-closed scope verification & per-item results (A14).
 */
export async function executeBulkApplicationAction(input: {
  applicationIds: string[];
  action: "assign" | "tag" | "stage";
  reviewerId?: string;
  tag?: string;
  toStage?: ApplicationStage;
  reason?: string;
  previewOnly?: boolean;
  actor: StaffSession;
}) {
  const uniqueIds = Array.from(new Set(input.applicationIds));
  const db = await getDb();
  const scopedReqIds = await getScopedRequisitionIds(input.actor);

  const rows = await db
    .select()
    .from(applications)
    .where(and(inArray(applications.id, uniqueIds), isNull(applications.deletedAt)));

  // Fail-closed authorization check across ALL selected items (EGM #10)
  for (const app of rows) {
    if (scopedReqIds !== null && (!app.requisitionId || !scopedReqIds.includes(app.requisitionId))) {
      throw new AuthError(403, "FORBIDDEN", "One or more selected applications are outside your assigned requisitions.");
    }
  }

  // All bulk mutations require decision authority (read-only reviewers cannot assign, tag, or change stage)
  await verifyPermission(input.actor, { requireDecide: true }, `bulk:${input.action}`);

  // PRD 7.4: Bulk rejection requires individual human review of every selected record
  const unreviewedForReject =
    input.action === "stage" && input.toStage === "rejected"
      ? rows.filter((r) => !r.firstReviewedAt).map((r) => r.id)
      : [];

  if (input.previewOnly) {
    return {
      previewOnly: true,
      requestedCount: uniqueIds.length,
      eligibleCount: rows.length - unreviewedForReject.length,
      excludedUnreviewedIds: unreviewedForReject,
    };
  }

  const results: { applicationId: string; ok: boolean; error?: string }[] = [];
  for (const app of rows) {
    try {
      if (input.action === "stage") {
        if (input.toStage === "rejected" && !app.firstReviewedAt) {
          results.push({
            applicationId: app.id,
            ok: false,
            error: "Individual human review is required before bulk rejection.",
          });
          continue;
        }
        await transitionApplicationStage({
          applicationId: app.id,
          toStage: input.toStage!,
          reason: input.reason,
          actor: input.actor,
        });
        results.push({ applicationId: app.id, ok: true });
      } else if (input.action === "assign") {
        await withTransaction(async (tx) => {
          await tx
            .update(applications)
            .set({ assignedReviewerId: input.reviewerId || null, updatedAt: new Date() })
            .where(eq(applications.id, app.id));
          await tx.insert(auditLog).values({
            id: newId("aud"),
            actorId: input.actor.userId,
            actorRole: input.actor.role,
            action: "bulk:assign_reviewer",
            entityType: "application",
            entityId: app.id,
            metadata: { reviewerId: input.reviewerId || null },
          });
        });
        results.push({ applicationId: app.id, ok: true });
      } else if (input.action === "tag" && input.tag?.trim()) {
        const nextTags = Array.from(new Set([...app.tags, input.tag.trim()]));
        await withTransaction(async (tx) => {
          await tx
            .update(applications)
            .set({ tags: nextTags, updatedAt: new Date() })
            .where(eq(applications.id, app.id));
          await tx.insert(auditLog).values({
            id: newId("aud"),
            actorId: input.actor.userId,
            actorRole: input.actor.role,
            action: "bulk:add_tag",
            entityType: "application",
            entityId: app.id,
            metadata: { tag: input.tag!.trim() },
          });
        });
        results.push({ applicationId: app.id, ok: true });
      }
    } catch (err) {
      results.push({
        applicationId: app.id,
        ok: false,
        error: err instanceof Error ? err.message : "Action failed",
      });
    }
  }

  return { previewOnly: false, results };
}

/**
 * Formula-injection-safe, RBAC-scoped CSV export with audit logging (PRD 13.2 & A10).
 */
export async function exportApplicationsCsv(
  session: StaffSession,
  filters: ApplicationFilters
): Promise<string> {
  await verifyPermission(
    session,
    { requireExport: true, requisitionId: filters.requisitionId },
    "applications:export"
  );

  const list = await queryInbox(session, filters, true);

  const headers = [
    "Receipt Ref",
    "Role Title",
    "Requisition",
    "Intake Type",
    "Candidate Name",
    "Email",
    "City",
    "Country",
    "Stage",
    "Effective Score",
    "Tier",
    "Assigned Reviewer",
    "Received UTC",
  ];

  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...list.items.map((item) =>
      [
        item.receiptRef,
        item.postingTitle,
        item.requisitionRef || "",
        item.intakeType,
        item.candidateName,
        item.candidateEmail,
        item.candidateCity,
        item.candidateCountry,
        item.stage,
        item.effectiveScore ?? "",
        item.effectiveTier ?? "",
        item.assignedReviewerName ?? "",
        item.createdAt,
      ]
        .map(escapeCsvCell)
        .join(",")
    ),
  ];

  const db = await getDb();
  await db.insert(auditLog).values({
    id: newId("aud"),
    actorId: session.userId,
    actorRole: session.role,
    action: "applications:export_csv",
    entityType: "export",
    entityId: filters.requisitionId || "scoped_inbox",
    metadata: { rowCount: list.items.length, intakeType: filters.intakeType ?? "application" },
  });

  return lines.join("\r\n");
}
