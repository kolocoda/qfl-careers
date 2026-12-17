import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import {
  auditLog,
  postings,
  postingVersions,
  questions,
  requisitionAssignments,
  requisitions,
  roleProfiles,
  rubricVersions,
  systemSettings,
  type PostingPublicContent,
  type RubricCriterion,
  type RubricMustHave,
} from "@/db/schema";
import { newId } from "@/lib/crypto";
import { draftRubricFromProfile } from "@/lib/ai/evaluator";
import type { StaffSession } from "@/lib/auth";

export class DomainError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function slugifyTitle(title: string, suffix?: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return suffix ? `${base}-${suffix.toLowerCase()}` : base;
}

/**
 * Live SQL/domain truth table for posting acceptance eligibility (PRD 7.2 + EGM #12).
 * Never depends on a background cron flipping scheduled -> open -> closed.
 */
export function computeEffectivePublicStatus(
  posting: {
    state: string;
    opensAt: Date | null;
    closesAt: Date | null;
  },
  now = new Date()
): "open" | "paused" | "closed" | "unavailable" {
  if (posting.state === "draft" || posting.state === "awaiting_approval" || posting.state === "withdrawn" || posting.state === "archived") {
    return "unavailable";
  }
  if (posting.state === "paused") {
    return "paused";
  }
  if (posting.state === "closed") {
    return "closed";
  }
  // state is 'open' or 'scheduled'
  if (posting.opensAt && posting.opensAt.getTime() > now.getTime()) {
    return "unavailable"; // scheduled in the future -> generic unavailable response (PRD 6.3)
  }
  if (posting.closesAt && posting.closesAt.getTime() <= now.getTime()) {
    return "closed"; // expired WAT window -> Applications have closed (PRD 6.3 & A03)
  }
  return "open";
}

export function buildPublicContentFromProfile(
  profile: typeof roleProfiles.$inferSelect,
  req?: typeof requisitions.$inferSelect | null
): PostingPublicContent {
  const jd = profile.structuredJd;
  const variableNotes: string[] = [];
  if (jd.bonusTargetPercent) {
    variableNotes.push(
      `Annual performance bonus target of ${jd.bonusTargetPercent}% of annual base salary, subject to approved performance plan and payout conditions.`
    );
  }
  if (jd.profitSharingEligible) {
    variableNotes.push("Eligible for executive profit sharing under approved performance, collection and profit conditions.");
  }
  if (jd.commissionEligible) {
    variableNotes.push("Deal-owner commission may apply to eligible net collected sales under written incentive terms, paid separately from base and target bonus.");
  }

  const salaryMin = req?.salaryMin ?? jd.salaryMin ?? null;
  const salaryMax = req?.salaryMax ?? jd.salaryMax ?? null;
  const currency = (req?.salaryCurrency as "NGN" | "USD") || jd.salaryCurrency || "NGN";
  const period = (req?.salaryPeriod as "monthly" | "annual") || jd.salaryPeriod || "monthly";
  const basis = (req?.salaryBasis as "gross" | "net") || jd.salaryBasis || "gross";
  const negotiable = req?.salaryNegotiable ?? jd.salaryNegotiable ?? true;
  const provisional = profile.classification === "pos_interest" ? true : (req?.salaryProvisional ?? jd.salaryProvisional ?? false);
  const sym = currency === "USD" ? "US$" : "₦";
  const summaryText =
    req?.approvedCompensationNote ||
    (salaryMin && salaryMax
      ? `${sym}${salaryMin.toLocaleString("en-US")} to ${sym}${salaryMax.toLocaleString("en-US")} ${basis} per ${period === "monthly" ? "month" : "year"}${negotiable ? " (negotiable based on relevant experience)" : ""}`
      : jd.compensationText);

  return {
    title: req?.title || profile.title,
    department: req?.department || profile.department,
    productLine: req?.productLine || profile.productLine,
    location: req?.location || profile.location,
    workPattern: req?.workPattern || profile.workPattern,
    workArrangement: ((req?.workArrangement || profile.workArrangement) as "on_site" | "hybrid" | "remote") || "on_site",
    reportsTo: profile.reportsTo,
    engagement: req?.engagement || profile.engagement,
    classification: profile.classification as PostingPublicContent["classification"],
    overview: jd.overview,
    responsibilities: jd.responsibilities,
    decisionAuthority: jd.decisionAuthority,
    requiredQualifications: jd.requiredQualifications,
    preferredExperience: jd.preferredExperience,
    evidencePrompt: jd.evidencePrompt,
    whyJoinQfl: jd.whyJoinQfl,
    performanceMeasures: jd.performanceMeasures,
    compensationDisplay: {
      min: salaryMin,
      max: salaryMax,
      currency,
      period,
      basis,
      negotiable,
      provisional,
      summaryText,
      variableCompNotes: variableNotes,
      relocationPolicy: jd.relocationPolicy,
      expatriateTerms: profile.classification === "expatriate" ? (req?.expatriateTerms || jd.expatriateTerms || null) : null,
    },
    vendorInstructions: profile.classification === "contracted_service" ? jd.vendorSubmissionTerms || null : null,
    approvedTimeline: "Shortlisted candidates are typically contacted within 10 working days of the closing date.",
  };
}

/**
 * Creates a draft requisition + draft posting (or POS interest campaign) from a catalogue profile.
 * Blocks contracted_service (QFL-057) from creating employment requisitions or candidate intake (A09).
 */
export async function createRequisitionAndPostingFromProfile(input: {
  profileId: string;
  headcountTarget?: number;
  cycle?: string;
  budgetApprovalRef?: string;
  slug?: string;
  salaryMin?: number;
  salaryMax?: number;
  actor: StaffSession;
}) {
  return withTransaction(async (tx) => {
    const profRows = await tx
      .select()
      .from(roleProfiles)
      .where(eq(roleProfiles.id, input.profileId))
      .limit(1);
    const profile = profRows[0];
    if (!profile) throw new DomainError(404, "PROFILE_NOT_FOUND", "Role profile not found.");

    if (profile.classification === "contracted_service") {
      throw new DomainError(
        422,
        "CONTRACTED_SERVICE_NOT_RECRUITMENT",
        "Security Guard Services is a contracted procurement brief and cannot create an employee requisition or CV intake."
      );
    }

    const cycle = input.cycle || "2026-Q4";
    const isInterest = profile.classification === "pos_interest";
    const slug = input.slug || slugifyTitle(profile.title, `${profile.sourceId}-${Math.random().toString(36).slice(2, 6)}`);

    let requisitionId: string | null = null;
    let createdReq: typeof requisitions.$inferSelect | null = null;

    if (!isInterest) {
      requisitionId = newId("req");
      const reqRef = `REQ-${cycle}-${profile.sourceId}-${Math.floor(100 + Math.random() * 899)}`;
      const headcountTarget = Math.max(1, input.headcountTarget ?? 1);

      await tx.insert(requisitions).values({
        id: requisitionId,
        reference: reqRef,
        profileId: profile.id,
        ownerId: input.actor.userId,
        title: profile.title,
        department: profile.department,
        productLine: profile.productLine,
        location: profile.location,
        workPattern: profile.workPattern,
        workArrangement: profile.workArrangement,
        engagement: profile.engagement,
        classification: profile.classification,
        headcountTarget,
        headcountFilled: 0,
        cycle,
        budgetApprovalRef: input.budgetApprovalRef ?? null,
        salaryMin: input.salaryMin ?? profile.structuredJd.salaryMin ?? null,
        salaryMax: input.salaryMax ?? profile.structuredJd.salaryMax ?? null,
        salaryCurrency: profile.structuredJd.salaryCurrency,
        salaryPeriod: profile.structuredJd.salaryPeriod,
        salaryBasis: profile.structuredJd.salaryBasis,
        salaryNegotiable: profile.structuredJd.salaryNegotiable,
        salaryProvisional: false,
        expatriateTerms: profile.structuredJd.expatriateTerms ?? null,
        status: "draft",
      });

      await tx.insert(requisitionAssignments).values({
        id: newId("rass"),
        userId: input.actor.userId,
        requisitionId,
        accessLevel: "owner",
        canViewCv: true,
      });

      const rRows = await tx.select().from(requisitions).where(eq(requisitions.id, requisitionId)).limit(1);
      createdReq = rRows[0];

      // Auto-draft initial rubric (unapproved until approver confirms)
      const draftRubric = draftRubricFromProfile(profile);
      await tx.insert(rubricVersions).values({
        id: newId("rub"),
        requisitionId,
        versionNumber: 1,
        status: "draft",
        mustHaves: draftRubric.mustHaves,
        criteria: draftRubric.criteria,
        strongFitThreshold: 80,
        potentialFitThreshold: 60,
        changeSummary: "Initial draft generated from approved profile",
        createdBy: input.actor.userId,
      });
    }

    const postingId = newId("post");
    const versionId = newId("pver");
    const publicContent = buildPublicContentFromProfile(profile, createdReq);

    await tx.insert(postings).values({
      id: postingId,
      profileId: profile.id,
      requisitionId,
      intakeType: isInterest ? "interest" : "application",
      slug,
      state: "draft",
      cycle,
      currentVersionId: versionId,
    });

    await tx.insert(postingVersions).values({
      id: versionId,
      postingId,
      versionNumber: 1,
      publicContent,
      createdBy: input.actor.userId,
    });

    // Seed role-specific evidence prompt as Q1
    await tx.insert(questions).values({
      id: newId("q"),
      postingVersionId: versionId,
      position: 1,
      type: "long_text",
      prompt: profile.structuredJd.evidencePrompt,
      helpText: "Provide concrete scope, actions taken and verifiable outcomes. Anonymised client names are welcome.",
      required: true,
      maxLength: 2500,
      privateGradingGuidance: `Look for specific evidence matching ${profile.title} standards: baseline, personal responsibility, controls and measurable result.`,
      criterionKey: profile.sourceId === "QFL-010" ? "hardware_sales_ownership" : "role_evidence_response",
    });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: isInterest ? "interest_campaign:create_draft" : "requisition:create_draft",
      entityType: "posting",
      entityId: postingId,
      metadata: { profileSourceId: profile.sourceId, requisitionId, slug },
    });

    return { postingId, postingVersionId: versionId, requisitionId, slug };
  });
}

export async function approveRequisitionGates(input: {
  requisitionId: string;
  gates: ("content" | "funding" | "pay")[];
  budgetApprovalRef?: string;
  actor: StaffSession;
}) {
  return withTransaction(async (tx) => {
    const rows = await tx.select().from(requisitions).where(eq(requisitions.id, input.requisitionId)).limit(1);
    const req = rows[0];
    if (!req) throw new DomainError(404, "REQUISITION_NOT_FOUND", "Requisition not found.");

    const now = new Date();
    const updates: Partial<typeof requisitions.$inferInsert> = {
      updatedAt: now,
      version: req.version + 1,
    };
    if (input.budgetApprovalRef) updates.budgetApprovalRef = input.budgetApprovalRef;
    if (input.gates.includes("content")) {
      updates.contentApprovedBy = input.actor.userId;
      updates.contentApprovedAt = now;
    }
    if (input.gates.includes("funding")) {
      updates.fundingApprovedBy = input.actor.userId;
      updates.fundingApprovedAt = now;
    }
    if (input.gates.includes("pay")) {
      updates.payApprovedBy = input.actor.userId;
      updates.payApprovedAt = now;
    }

    await tx.update(requisitions).set(updates).where(eq(requisitions.id, req.id));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "requisition:approve_gates",
      entityType: "requisition",
      entityId: req.id,
      metadata: { gates: input.gates },
    });

    const updated = await tx.select().from(requisitions).where(eq(requisitions.id, req.id)).limit(1);
    return updated[0];
  });
}

export async function transitionPostingState(input: {
  postingId: string;
  action: "publish" | "schedule" | "pause" | "resume" | "close" | "withdraw";
  opensAt?: Date | null;
  closesAt?: Date | null;
  reason?: string;
  actor: StaffSession;
}) {
  return withTransaction(async (tx) => {
    const rows = await tx.select().from(postings).where(eq(postings.id, input.postingId)).limit(1);
    const posting = rows[0];
    if (!posting) throw new DomainError(404, "POSTING_NOT_FOUND", "Posting not found.");

    if (posting.intakeType === "vendor_brief") {
      throw new DomainError(422, "VENDOR_BRIEF_BLOCKED", "Contracted service entries cannot be published as recruitment postings.");
    }

    const now = new Date();
    let nextState = posting.state;
    let opensAt = posting.opensAt;
    let closesAt = posting.closesAt;

    if (input.action === "publish" || input.action === "schedule" || input.action === "resume") {
      if (posting.intakeType === "application") {
        if (!posting.requisitionId) {
          throw new DomainError(422, "REQUISITION_REQUIRED", "An approved requisition is required before publishing an employment role.");
        }
        const reqRows = await tx.select().from(requisitions).where(eq(requisitions.id, posting.requisitionId)).limit(1);
        const req = reqRows[0];
        if (!req || !req.contentApprovedAt || !req.fundingApprovedAt || !req.payApprovedAt) {
          throw new DomainError(
            422,
            "APPROVAL_GATES_INCOMPLETE",
            "Content, funding and public compensation approvals are all required before publishing."
          );
        }
        await tx
          .update(requisitions)
          .set({ status: "open", updatedAt: now })
          .where(eq(requisitions.id, req.id));
      } else if (posting.intakeType === "interest") {
        if (!posting.contentApprovedAt && input.action !== "resume") {
          // Record content approval by authorised publisher if not separately stamped
          await tx
            .update(postings)
            .set({ contentApprovedBy: input.actor.userId, contentApprovedAt: now })
            .where(eq(postings.id, posting.id));
        }
      }

      if (input.opensAt !== undefined) opensAt = input.opensAt;
      if (input.closesAt !== undefined) closesAt = input.closesAt;
      if (opensAt && closesAt && closesAt <= opensAt) {
        throw new DomainError(422, "INVALID_SCHEDULE", "Closing date must be after opening date.");
      }

      if (input.action === "schedule" && opensAt && opensAt > now) {
        nextState = "scheduled";
      } else {
        nextState = "open";
        if (!opensAt) opensAt = now;
      }
    } else if (input.action === "pause") {
      nextState = "paused";
    } else if (input.action === "close") {
      nextState = "closed";
      if (!closesAt || closesAt > now) closesAt = now;
    } else if (input.action === "withdraw") {
      nextState = "withdrawn";
    }

    await tx
      .update(postings)
      .set({
        state: nextState,
        opensAt,
        closesAt,
        publishedAt: nextState === "open" || nextState === "scheduled" ? posting.publishedAt || now : posting.publishedAt,
        publishedBy: nextState === "open" || nextState === "scheduled" ? input.actor.userId : posting.publishedBy,
        withdrawalReason: input.action === "withdraw" ? input.reason || "Withdrawn by HR" : posting.withdrawalReason,
        version: posting.version + 1,
        updatedAt: now,
      })
      .where(eq(postings.id, posting.id));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: `posting:${input.action}`,
      entityType: "posting",
      entityId: posting.id,
      metadata: {
        fromState: posting.state,
        toState: nextState,
        opensAt: opensAt?.toISOString() ?? null,
        closesAt: closesAt?.toISOString() ?? null,
        reason: input.reason ?? null,
      },
    });

    const updated = await tx.select().from(postings).where(eq(postings.id, posting.id)).limit(1);
    return updated[0];
  });
}

/**
 * Updates questions by creating an immutable new posting_version so earlier accepted submissions
 * preserve their exact question snapshots while stale in-flight forms receive 409 recovery (A07).
 */
export async function updatePostingQuestions(input: {
  postingId: string;
  questions: {
    type: "short_text" | "long_text" | "numeric" | "single_choice" | "multi_choice";
    prompt: string;
    helpText?: string;
    options?: string[];
    required: boolean;
    maxLength?: number;
    minVal?: number;
    maxVal?: number;
    privateGradingGuidance?: string;
    criterionKey?: string;
  }[];
  actor: StaffSession;
}) {
  return withTransaction(async (tx) => {
    const pRows = await tx.select().from(postings).where(eq(postings.id, input.postingId)).limit(1);
    const posting = pRows[0];
    if (!posting || !posting.currentVersionId) {
      throw new DomainError(404, "POSTING_NOT_FOUND", "Posting not found.");
    }

    const curVerRows = await tx
      .select()
      .from(postingVersions)
      .where(eq(postingVersions.id, posting.currentVersionId))
      .limit(1);
    const curVer = curVerRows[0];
    if (!curVer) throw new DomainError(404, "VERSION_NOT_FOUND", "Current posting version missing.");

    const newVerId = newId("pver");
    const nextVersionNumber = curVer.versionNumber + 1;

    await tx.insert(postingVersions).values({
      id: newVerId,
      postingId: posting.id,
      versionNumber: nextVersionNumber,
      publicContent: curVer.publicContent,
      createdBy: input.actor.userId,
    });

    for (let i = 0; i < input.questions.length; i++) {
      const q = input.questions[i];
      await tx.insert(questions).values({
        id: newId("q"),
        postingVersionId: newVerId,
        position: i + 1,
        type: q.type,
        prompt: q.prompt,
        helpText: q.helpText ?? null,
        options: q.options ?? null,
        required: q.required,
        maxLength: q.maxLength ?? 2500,
        minVal: q.minVal ?? null,
        maxVal: q.maxVal ?? null,
        privateGradingGuidance: q.privateGradingGuidance ?? null,
        criterionKey: q.criterionKey ?? null,
      });
    }

    await tx
      .update(postings)
      .set({
        currentVersionId: newVerId,
        version: posting.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(postings.id, posting.id));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "posting:update_questions",
      entityType: "posting",
      entityId: posting.id,
      metadata: { newVersionId: newVerId, versionNumber: nextVersionNumber, count: input.questions.length },
    });

    return { postingVersionId: newVerId, versionNumber: nextVersionNumber };
  });
}

export async function saveAndApproveRubric(input: {
  requisitionId: string;
  mustHaves: RubricMustHave[];
  criteria: RubricCriterion[];
  strongFitThreshold?: number;
  potentialFitThreshold?: number;
  changeSummary?: string;
  approve: boolean;
  actor: StaffSession;
}) {
  const totalWeight = input.criteria.reduce((sum, c) => sum + c.weight, 0);
  if (totalWeight !== 100) {
    throw new DomainError(
      422,
      "INVALID_RUBRIC_WEIGHTS",
      `Rubric criterion weights must total 100 (received ${totalWeight}).`
    );
  }
  if (input.criteria.length === 0) {
    throw new DomainError(422, "EMPTY_RUBRIC", "Rubric must contain at least one criterion.");
  }

  return withTransaction(async (tx) => {
    const reqRows = await tx.select().from(requisitions).where(eq(requisitions.id, input.requisitionId)).limit(1);
    const req = reqRows[0];
    if (!req) throw new DomainError(404, "REQUISITION_NOT_FOUND", "Requisition not found.");

    const existing = await tx
      .select({ v: rubricVersions.versionNumber })
      .from(rubricVersions)
      .where(eq(rubricVersions.requisitionId, req.id));
    const nextVersion = Math.max(0, ...existing.map((e) => e.v)) + 1;
    const rubricId = newId("rub");
    const now = new Date();

    if (input.approve) {
      await tx
        .update(rubricVersions)
        .set({ status: "archived" })
        .where(and(eq(rubricVersions.requisitionId, req.id), eq(rubricVersions.status, "approved")));
    }

    await tx.insert(rubricVersions).values({
      id: rubricId,
      requisitionId: req.id,
      versionNumber: nextVersion,
      status: input.approve ? "approved" : "draft",
      mustHaves: input.mustHaves,
      criteria: input.criteria,
      strongFitThreshold: input.strongFitThreshold ?? 80,
      potentialFitThreshold: input.potentialFitThreshold ?? 60,
      changeSummary: input.changeSummary ?? null,
      createdBy: input.actor.userId,
      approvedBy: input.approve ? input.actor.userId : null,
      approvedAt: input.approve ? now : null,
    });

    if (input.approve) {
      await tx
        .update(requisitions)
        .set({ activeRubricVersionId: rubricId, updatedAt: now })
        .where(eq(requisitions.id, req.id));
    }

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: input.approve ? "rubric:approve" : "rubric:save_draft",
      entityType: "rubric",
      entityId: rubricId,
      metadata: { requisitionId: req.id, versionNumber: nextVersion },
    });

    const created = await tx.select().from(rubricVersions).where(eq(rubricVersions.id, rubricId)).limit(1);
    return created[0];
  });
}

// ---------------------------------------------------------------------------
// Public Allowlisted DTO Queries (EGM #5: NEVER return private grading/budget)
// ---------------------------------------------------------------------------

export interface PublicPostingSummary {
  id: string;
  slug: string;
  intakeType: "application" | "interest";
  status: "open" | "paused" | "closed";
  title: string;
  department: string;
  productLine: string;
  location: string;
  workArrangement: string;
  workPattern: string;
  engagement: string;
  classification: string;
  compensationSummary: string;
  salaryProvisional: boolean;
  publishedAt: string | null;
  closesAt: string | null;
}

export async function listPublicPostings(filters: {
  intakeType?: "application" | "interest";
  q?: string;
  department?: string;
  productLine?: string;
  workArrangement?: string;
  engagement?: string;
  limit?: number;
  offset?: number;
  now?: Date;
}) {
  const db = await getDb();
  const now = filters.now ?? new Date();

  const rows = await db
    .select({
      posting: postings,
      version: postingVersions,
    })
    .from(postings)
    .innerJoin(postingVersions, eq(postings.currentVersionId, postingVersions.id))
    .where(inArray(postings.state, ["open", "scheduled"]))
    .orderBy(desc(postings.publishedAt), desc(postings.createdAt));

  // Filter strictly to live open postings of application or interest type (never vendor_brief)
  const openItems = rows
    .filter(({ posting }) => {
      if (posting.intakeType !== "application" && posting.intakeType !== "interest") return false;
      return computeEffectivePublicStatus(posting, now) === "open";
    })
    .map(({ posting, version }): PublicPostingSummary => {
      const c = version.publicContent;
      return {
        id: posting.id,
        slug: posting.slug,
        intakeType: posting.intakeType as "application" | "interest",
        status: "open",
        title: c.title,
        department: c.department,
        productLine: c.productLine,
        location: c.location,
        workArrangement: c.workArrangement,
        workPattern: c.workPattern,
        engagement: c.engagement,
        classification: c.classification,
        compensationSummary: c.compensationDisplay.summaryText,
        salaryProvisional: c.compensationDisplay.provisional,
        publishedAt: posting.publishedAt?.toISOString() ?? null,
        closesAt: posting.closesAt?.toISOString() ?? null,
      };
    });

  const openApplicationCount = openItems.filter((i) => i.intakeType === "application").length;
  const openInterestCount = openItems.filter((i) => i.intakeType === "interest").length;

  const targetType = filters.intakeType ?? "application";
  const byType = openItems.filter((i) => i.intakeType === targetType);

  const facets = {
    departments: Array.from(new Set(byType.map((i) => i.department))).sort(),
    productLines: Array.from(new Set(byType.map((i) => i.productLine))).sort(),
    workArrangements: Array.from(new Set(byType.map((i) => i.workArrangement))).sort(),
    engagements: Array.from(new Set(byType.map((i) => i.engagement))).sort(),
  };

  let filtered = byType;
  if (filters.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.department.toLowerCase().includes(q) ||
        i.productLine.toLowerCase().includes(q)
    );
  }
  if (filters.department) filtered = filtered.filter((i) => i.department === filters.department);
  if (filters.productLine) filtered = filtered.filter((i) => i.productLine === filters.productLine);
  if (filters.workArrangement) filtered = filtered.filter((i) => i.workArrangement === filters.workArrangement);
  if (filters.engagement) filtered = filtered.filter((i) => i.engagement === filters.engagement);

  const limit = Math.min(200, Math.max(1, filters.limit ?? 20));
  const offset = Math.max(0, filters.offset ?? 0);
  const page = filtered.slice(offset, offset + limit);

  // Check if contracted Security Guard Services procurement notice is enabled (default: false)
  const vendorSetting = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, "vendor_brief_public_enabled"))
    .limit(1);
  const vendorBriefEnabled = Boolean(vendorSetting[0]?.value === true);

  return {
    items: page,
    total: filtered.length,
    nextOffset: offset + limit < filtered.length ? offset + limit : null,
    counts: {
      openRoles: openApplicationCount,
      interestCampaigns: openInterestCount,
    },
    facets,
    vendorBriefEnabled,
  };
}

export async function getPublicPostingBySlug(slug: string, now = new Date()) {
  const db = await getDb();
  const rows = await db
    .select({
      posting: postings,
      version: postingVersions,
    })
    .from(postings)
    .innerJoin(postingVersions, eq(postings.currentVersionId, postingVersions.id))
    .where(eq(postings.slug, slug))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  if (row.posting.intakeType === "vendor_brief") return null;

  const effectiveStatus = computeEffectivePublicStatus(row.posting, now);
  if (effectiveStatus === "unavailable") {
    return null; // Drafts, unpublished, withdrawn, future-scheduled return generic 404 (PRD 6.3)
  }

  const qRows = await db
    .select({
      id: questions.id,
      position: questions.position,
      type: questions.type,
      prompt: questions.prompt,
      helpText: questions.helpText,
      options: questions.options,
      required: questions.required,
      maxLength: questions.maxLength,
      minVal: questions.minVal,
      maxVal: questions.maxVal,
      // Explicitly OMIT privateGradingGuidance & criterionKey!
    })
    .from(questions)
    .where(eq(questions.postingVersionId, row.version.id))
    .orderBy(questions.position);

  return {
    id: row.posting.id,
    slug: row.posting.slug,
    postingVersionId: row.version.id,
    versionNumber: row.version.versionNumber,
    intakeType: row.posting.intakeType as "application" | "interest",
    status: effectiveStatus, // 'open' | 'paused' | 'closed'
    opensAt: row.posting.opensAt?.toISOString() ?? null,
    closesAt: row.posting.closesAt?.toISOString() ?? null,
    publishedAt: row.posting.publishedAt?.toISOString() ?? null,
    content: row.version.publicContent,
    questions: qRows,
  };
}
