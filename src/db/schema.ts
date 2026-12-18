import {
  pgTable,
  text,
  integer,
  bigint,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// ---------------------------------------------------------------------------
// 1. Staff Users, Sessions & Requisition Assignments (RBAC)
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull(), // 'admin' | 'recruiter' | 'hiring_manager' | 'reviewer'
  passwordHash: text("password_hash").notNull(),
  temporaryPasswordUntil: timestamp("temporary_password_until", { withTimezone: true }),
  setupTokenHash: text("setup_token_hash").unique(),
  setupExpiresAt: timestamp("setup_expires_at", { withTimezone: true }),
  canPublish: boolean("can_publish").notNull().default(false),
  canDecide: boolean("can_decide").notNull().default(false),
  canExport: boolean("can_export").notNull().default(false),
  canViewCv: boolean("can_view_cv").notNull().default(true),
  canApproveRubric: boolean("can_approve_rubric").notNull().default(false),
  allRequisitionsAccess: boolean("all_requisitions_access").notNull().default(false),
  canUseIntelligence: boolean("can_use_intelligence").notNull().default(true),
  canViewAllIntelligence: boolean("can_view_all_intelligence").notNull().default(false),
  canManageAiModels: boolean("can_manage_ai_models").notNull().default(false),
  canViewAllAiUsage: boolean("can_view_all_ai_usage").notNull().default(false),
  canViewAegis: boolean("can_view_aegis").notNull().default(false),
  canManageAegis: boolean("can_manage_aegis").notNull().default(false),
  failedLoginCount: integer("failed_login_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  mfaRequired: boolean("mfa_required").notNull().default(false),
  mfaCodeHash: text("mfa_code_hash"),
  mfaCodeExpiresAt: timestamp("mfa_code_expires_at", { withTimezone: true }),
  aegisNotifyT2AutoResolved: boolean("aegis_notify_t2_auto_resolved").notNull().default(true),
  aegisNotifyT4Digest: boolean("aegis_notify_t4_digest").notNull().default(true),
  notificationsReadBefore: timestamp("notifications_read_before", { withTimezone: true }).notNull().defaultNow(),
  recoveryHashes: jsonb("recovery_hashes").$type<string[]>().notNull().default([]),
  isActive: boolean("is_active").notNull().default(true),
  invitedBy: text("invited_by"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const staffPasskeys = pgTable(
  "staff_passkeys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    label: text("label").notNull().default("Security Passkey"),
    transports: jsonb("transports").$type<string[]>().notNull().default([]),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    recoveryHashes: jsonb("recovery_hashes").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_staff_passkeys_user_id").on(t.userId)]
);

export const passkeyChallenges = pgTable("passkey_challenges", {
  tokenHash: text("token_hash").primaryKey(),
  challenge: text("challenge").notNull(),
  purpose: text("purpose").notNull(),
  binding: text("binding"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    passkeyId: text("passkey_id"),
    mfaVerifiedAt: timestamp("mfa_verified_at", { withTimezone: true }),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    stepupVerifiedUntil: timestamp("stepup_verified_until", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_sessions_token_hash").on(t.tokenHash), index("idx_sessions_user").on(t.userId)]
);

// ---------------------------------------------------------------------------
// 2. Role Profiles & Profile Versions (64-Profile Catalogue)
// ---------------------------------------------------------------------------

export interface StructuredJd {
  aboutQfl?: string;
  overview: string;
  responsibilities: { section: string; items: string[] }[];
  decisionAuthority?: string;
  requiredQualifications: string[];
  preferredExperience: string[];
  evidencePrompt: string;
  whyJoinQfl?: string;
  performanceMeasures: { metric: string; description: string }[];
  compensationText: string;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency: "NGN" | "USD";
  salaryPeriod: "monthly" | "annual";
  salaryBasis: "gross" | "net";
  salaryNegotiable: boolean;
  salaryProvisional: boolean;
  bonusTargetPercent?: number | null;
  profitSharingEligible?: boolean;
  commissionEligible?: boolean;
  relocationPolicy: string;
  expatriateTerms?: string | null;
  vendorSubmissionTerms?: string | null;
}

export const roleProfiles = pgTable(
  "role_profiles",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id").notNull().unique(), // QFL-001 .. QFL-064
    batch: integer("batch").notNull(), // 1..7
    batchLabel: text("batch_label").notNull(),
    sourcePages: text("source_pages").notNull(), // e.g. "9-12"
    sourceRevision: text("source_revision").notNull().default("2026-12-15"),
    classification: text("classification").notNull(), // 'employment' | 'expatriate' | 'pos_interest' | 'contracted_service'
    title: text("title").notNull(),
    department: text("department").notNull(),
    productLine: text("product_line").notNull(), // 'LED Lighting' | 'Telecom Equipment' | 'Point of Sale (POS)' | 'Shared Operations' | 'Corporate Services' | 'Site Security'
    location: text("location").notNull().default("On-site at QFL's Enugu office and factory"),
    workPattern: text("work_pattern").notNull().default("Enugu-based, in person"),
    workArrangement: text("work_arrangement").notNull().default("on_site"), // 'on_site' | 'hybrid' | 'remote'
    reportsTo: text("reports_to").notNull(),
    engagement: text("engagement").notNull(), // 'Direct employment' | 'Expatriate assignment' | 'Proposed direct role' | 'Contracted service'
    structuredJd: jsonb("structured_jd").$type<StructuredJd>().notNull(),
    legacyApplyNote: text("legacy_apply_note"),
    importFlags: jsonb("import_flags").$type<string[]>().notNull().default([]),
    privateImportNotes: text("private_import_notes"),
    reviewStatus: text("review_status").notNull().default("reviewed"), // 'needs_review' | 'reviewed' | 'conflict_pending'
    locallyEdited: boolean("locally_edited").notNull().default(false),
    pendingImportDiff: jsonb("pending_import_diff").$type<Record<string, unknown> | null>(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_role_profiles_classification").on(t.classification),
    index("idx_role_profiles_batch").on(t.batch),
  ]
);

export const profileVersions = pgTable("profile_versions", {
  id: text("id").primaryKey(),
  profileId: text("profile_id")
    .notNull()
    .references(() => roleProfiles.id, { onDelete: "cascade" }),
  versionNumber: integer("version_number").notNull(),
  sourceRevision: text("source_revision").notNull(),
  title: text("title").notNull(),
  structuredJd: jsonb("structured_jd").$type<StructuredJd>().notNull(),
  contentHash: text("content_hash").notNull(),
  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// 3. Requisitions, Postings, Posting Versions, Questions & Rubrics
// ---------------------------------------------------------------------------

export const requisitions = pgTable(
  "requisitions",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull().unique(), // REQ-2026-001
    profileId: text("profile_id")
      .notNull()
      .references(() => roleProfiles.id),
    profileVersionId: text("profile_version_id").references(() => profileVersions.id),
    ownerId: text("owner_id").references(() => users.id),
    title: text("title").notNull(),
    department: text("department").notNull(),
    productLine: text("product_line").notNull(),
    location: text("location").notNull(),
    workPattern: text("work_pattern").notNull(),
    workArrangement: text("work_arrangement").notNull().default("on_site"),
    engagement: text("engagement").notNull(),
    classification: text("classification").notNull(), // 'employment' | 'expatriate'
    headcountTarget: integer("headcount_target").notNull().default(1),
    headcountFilled: integer("headcount_filled").notNull().default(0),
    cycle: text("cycle").notNull().default("2026-Q4"),
    budgetApprovalRef: text("budget_approval_ref"),
    salaryMin: integer("salary_min"),
    salaryMax: integer("salary_max"),
    salaryCurrency: text("salary_currency").notNull().default("NGN"),
    salaryPeriod: text("salary_period").notNull().default("monthly"),
    salaryBasis: text("salary_basis").notNull().default("gross"),
    salaryNegotiable: boolean("salary_negotiable").notNull().default(true),
    salaryProvisional: boolean("salary_provisional").notNull().default(false),
    approvedCompensationNote: text("approved_compensation_note"),
    expatriateTerms: text("expatriate_terms"),
    contentApprovedBy: text("content_approved_by").references(() => users.id),
    contentApprovedAt: timestamp("content_approved_at", { withTimezone: true }),
    fundingApprovedBy: text("funding_approved_by").references(() => users.id),
    fundingApprovedAt: timestamp("funding_approved_at", { withTimezone: true }),
    payApprovedBy: text("pay_approved_by").references(() => users.id),
    payApprovedAt: timestamp("pay_approved_at", { withTimezone: true }),
    activeRubricVersionId: text("active_rubric_version_id"),
    scoreSortingEnabled: boolean("score_sorting_enabled").notNull().default(false),
    status: text("status").notNull().default("draft"), // 'draft' | 'approved' | 'open' | 'filled' | 'closed' | 'cancelled'
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("chk_headcount_bounds", sql`${t.headcountFilled} >= 0 AND ${t.headcountFilled} <= ${t.headcountTarget}`),
    check("chk_headcount_positive", sql`${t.headcountTarget} >= 1`),
  ]
);

export const requisitionAssignments = pgTable(
  "requisition_assignments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requisitionId: text("requisition_id")
      .notNull()
      .references(() => requisitions.id, { onDelete: "cascade" }),
    accessLevel: text("access_level").notNull().default("reviewer"), // 'owner' | 'recruiter' | 'hiring_manager' | 'reviewer'
    canViewCv: boolean("can_view_cv").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uniq_user_requisition").on(t.userId, t.requisitionId)]
);

export const postings = pgTable(
  "postings",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => roleProfiles.id),
    requisitionId: text("requisition_id").references(() => requisitions.id),
    intakeType: text("intake_type").notNull(), // 'application' | 'interest' | 'vendor_brief'
    slug: text("slug").notNull().unique(),
    state: text("state").notNull().default("draft"), // 'draft' | 'awaiting_approval' | 'scheduled' | 'open' | 'paused' | 'closed' | 'withdrawn' | 'archived'
    cycle: text("cycle").notNull().default("2026-Q4"),
    opensAt: timestamp("opens_at", { withTimezone: true }),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishedBy: text("published_by").references(() => users.id),
    contentApprovedBy: text("content_approved_by").references(() => users.id),
    contentApprovedAt: timestamp("content_approved_at", { withTimezone: true }),
    currentVersionId: text("current_version_id"),
    linkedFundedRequisitionId: text("linked_funded_requisition_id").references(() => requisitions.id),
    withdrawalReason: text("withdrawal_reason"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_postings_public_discovery").on(t.state, t.intakeType, t.opensAt, t.closesAt),
    index("idx_postings_requisition").on(t.requisitionId),
  ]
);

export interface PostingPublicContent {
  title: string;
  department: string;
  productLine: string;
  location: string;
  workPattern: string;
  workArrangement: "on_site" | "hybrid" | "remote";
  reportsTo: string;
  engagement: string;
  classification: "employment" | "expatriate" | "pos_interest" | "contracted_service";
  aboutQfl?: string;
  overview: string;
  responsibilities: { section: string; items: string[] }[];
  decisionAuthority?: string;
  requiredQualifications: string[];
  preferredExperience: string[];
  evidencePrompt: string;
  whyJoinQfl?: string;
  performanceMeasures: { metric: string; description: string }[];
  compensationDisplay: {
    min?: number | null;
    max?: number | null;
    currency: "NGN" | "USD";
    period: "monthly" | "annual";
    basis: "gross" | "net";
    negotiable: boolean;
    provisional: boolean;
    summaryText: string;
    variableCompNotes: string[];
    relocationPolicy: string;
    expatriateTerms?: string | null;
  };
  vendorInstructions?: string | null;
  approvedTimeline?: string | null;
}

export const postingVersions = pgTable("posting_versions", {
  id: text("id").primaryKey(),
  postingId: text("posting_id")
    .notNull()
    .references(() => postings.id, { onDelete: "cascade" }),
  versionNumber: integer("version_number").notNull(),
  publicContent: jsonb("public_content").$type<PostingPublicContent>().notNull(),
  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const questions = pgTable(
  "questions",
  {
    id: text("id").primaryKey(),
    postingVersionId: text("posting_version_id")
      .notNull()
      .references(() => postingVersions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    type: text("type").notNull(), // 'short_text' | 'long_text' | 'numeric' | 'single_choice' | 'multi_choice'
    prompt: text("prompt").notNull(),
    helpText: text("help_text"),
    options: jsonb("options").$type<string[]>(),
    required: boolean("required").notNull().default(true),
    maxLength: integer("max_length").default(2500),
    minVal: integer("min_val"),
    maxVal: integer("max_val"),
    privateGradingGuidance: text("private_grading_guidance"),
    criterionKey: text("criterion_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_questions_posting_version").on(t.postingVersionId, t.position)]
);

export interface RubricCriterion {
  key: string;
  name: string;
  weight: number; // percentage points; all criteria sum to 100
  evidenceGuide: string;
  anchors: Record<"0" | "1" | "2" | "3" | "4", string>;
  keywords?: string[];
}

export interface RubricMustHave {
  key: string;
  label: string;
  description: string;
  minYears?: number;
  keywords?: string[];
}

export const rubricVersions = pgTable(
  "rubric_versions",
  {
    id: text("id").primaryKey(),
    requisitionId: text("requisition_id")
      .notNull()
      .references(() => requisitions.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    status: text("status").notNull().default("draft"), // 'draft' | 'approved' | 'archived'
    mustHaves: jsonb("must_haves").$type<RubricMustHave[]>().notNull().default([]),
    criteria: jsonb("criteria").$type<RubricCriterion[]>().notNull(),
    strongFitThreshold: integer("strong_fit_threshold").notNull().default(80),
    potentialFitThreshold: integer("potential_fit_threshold").notNull().default(60),
    changeSummary: text("change_summary"),
    createdBy: text("created_by").references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_rubric_versions_req").on(t.requisitionId, t.versionNumber)]
);

// ---------------------------------------------------------------------------
// 4. Applicants, Attempts, Documents, Applications, Answers
// ---------------------------------------------------------------------------

export const applicants = pgTable("applicants", {
  id: text("id").primaryKey(),
  normalisedEmail: text("normalised_email").notNull().unique(),
  displayName: text("display_name").notNull(),
  phone: text("phone").notNull(),
  city: text("city").notNull(),
  country: text("country").notNull(),
  privacyStatus: text("privacy_status").notNull().default("active"), // 'active' | 'deletion_requested' | 'deleted'
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const submissionAttempts = pgTable(
  "submission_attempts",
  {
    id: text("id").primaryKey(),
    postingId: text("posting_id")
      .notNull()
      .references(() => postings.id),
    postingVersionId: text("posting_version_id")
      .notNull()
      .references(() => postingVersions.id),
    tokenHash: text("token_hash").notNull().unique(),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    attemptRef: text("attempt_ref").notNull().unique(),
    committedApplicationId: text("committed_application_id"),
    status: text("status").notNull().default("open"), // 'open' | 'committed' | 'duplicate_neutral' | 'expired' | 'abandoned'
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uniq_attempt_idempotency").on(t.postingId, t.idempotencyKey),
    index("idx_attempts_expires").on(t.status, t.expiresAt),
  ]
);

export interface ContactSnapshot {
  fullName: string;
  email: string;
  phone: string;
  city: string;
  country: string;
}

export interface AvailabilitySnapshot {
  startDate: string;
  canWorkOnSiteEnugu: "yes" | "relocating" | "uncertain" | "no";
  canTravelOrShift?: "yes" | "uncertain" | "no";
  relocationNote?: string;
}

export interface CandidateLinks {
  linkedin?: string;
  github?: string;
  portfolio?: string;
  other?: string;
}

export interface SourceAttribution {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  referrer?: string;
}

export const applications = pgTable(
  "applications",
  {
    id: text("id").primaryKey(),
    applicantId: text("applicant_id")
      .notNull()
      .references(() => applicants.id),
    postingId: text("posting_id")
      .notNull()
      .references(() => postings.id),
    postingVersionId: text("posting_version_id")
      .notNull()
      .references(() => postingVersions.id),
    requisitionId: text("requisition_id").references(() => requisitions.id),
    cycle: text("cycle").notNull(),
    intakeType: text("intake_type").notNull(), // 'application' | 'interest'
    receiptRef: text("receipt_ref").notNull().unique(),
    contactSnapshot: jsonb("contact_snapshot").$type<ContactSnapshot>().notNull(),
    availability: jsonb("availability").$type<AvailabilitySnapshot>().notNull(),
    shortNote: text("short_note").notNull(),
    coverLetter: text("cover_letter"),
    links: jsonb("links").$type<CandidateLinks>().notNull().default({}),
    sourceAttribution: jsonb("source_attribution").$type<SourceAttribution>().notNull().default({}),
    stage: text("stage").notNull().default("new"), // 'new' | 'shortlisted' | 'interview' | 'offer' | 'hired' | 'rejected' | 'declined' | 'withdrawn'
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    assignedReviewerId: text("assigned_reviewer_id").references(() => users.id),
    originatingInterestId: text("originating_interest_id"),
    aiOptOut: boolean("ai_opt_out").notNull().default(false),
    futureContactConsent: boolean("future_contact_consent").notNull().default(false),
    provisionalAcknowledged: boolean("provisional_acknowledged").notNull().default(false),
    noticeVersion: text("notice_version").notNull(),
    noticeAcceptedAt: timestamp("notice_accepted_at", { withTimezone: true }).notNull(),
    firstReviewedBy: text("first_reviewed_by").references(() => users.id),
    firstReviewedAt: timestamp("first_reviewed_at", { withTimezone: true }),
    currentEvaluationId: text("current_evaluation_id"),
    effectiveScore: integer("effective_score"),
    effectiveTier: text("effective_tier"), // 'strong_fit' | 'potential_fit' | 'weak_fit' | 'needs_review' | 'manual_only' | null
    overrideScore: integer("override_score"),
    overrideTier: text("override_tier"),
    flags: jsonb("flags").$type<string[]>().notNull().default([]),
    version: integer("version").notNull().default(1),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uniq_active_application_cycle")
      .on(t.postingId, t.cycle, t.intakeType, t.applicantId)
      .where(sql`${t.deletedAt} IS NULL AND ${t.stage} <> 'withdrawn'`),
    index("idx_applications_posting_stage").on(t.postingId, t.stage, t.createdAt),
    index("idx_applications_requisition_stage").on(t.requisitionId, t.stage, t.createdAt),
    index("idx_applications_intake_created").on(t.intakeType, t.createdAt),
  ]
);

export const answers = pgTable(
  "answers",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id),
    questionPromptSnapshot: text("question_prompt_snapshot").notNull(),
    answerValue: jsonb("answer_value").$type<string | number | string[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_answers_application").on(t.applicationId)]
);

export interface ParsedCvProfile {
  estimatedYearsExperience: number | null;
  roles: { title: string; company: string; duration?: string }[];
  education: string[];
  skills: string[];
  achievements: string[];
  unknowns: string[];
}

export const documents = pgTable(
  "documents",
  {
    id: text("id").primaryKey(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => submissionAttempts.id),
    applicationId: text("application_id").references(() => applications.id),
    storageKey: text("storage_key").notNull().unique(),
    quarantineStorageKey: text("quarantine_storage_key"),
    cdrApplied: boolean("cdr_applied").notNull().default(false),
    avEngine: text("av_engine"),
    pageCount: integer("page_count"),
    originalFilename: text("original_filename").notNull(),
    declaredMime: text("declared_mime").notNull(),
    detectedMime: text("detected_mime").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    scanStatus: text("scan_status").notNull().default("quarantined"), // 'quarantined' | 'scanning' | 'clean' | 'infected' | 'failed'
    scanNote: text("scan_note"),
    extractedText: text("extracted_text"),
    redactedText: text("redacted_text"),
    extractionQuality: text("extraction_quality"), // 'high' | 'low' | 'unreadable'
    parsedProfile: jsonb("parsed_profile").$type<ParsedCvProfile | null>(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_documents_attempt").on(t.attemptId),
    index("idx_documents_application").on(t.applicationId),
  ]
);

// ---------------------------------------------------------------------------
// 5. AI Evaluations, Overrides, Notes, Stage History, References & Verification
// ---------------------------------------------------------------------------

export interface CriterionRatingResult {
  criterionKey: string;
  criterionName: string;
  weight: number;
  rating: number | null; // 0..4 or null for Unknown
  status: "rated" | "unknown";
  rationale: string;
  excerpts: { source: "cv" | "short_note" | "answer"; quote: string; verified: boolean }[];
}

export interface MustHaveResult {
  key: string;
  label: string;
  status: "met" | "unmet" | "unclear";
  evidence?: string;
}

export const evaluations = pgTable(
  "evaluations",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    documentId: text("document_id").references(() => documents.id),
    rubricVersionId: text("rubric_version_id").references(() => rubricVersions.id),
    status: text("status").notNull(), // 'queued' | 'running' | 'completed' | 'needs_review' | 'failed' | 'manual_only' | 'blocked'
    sourceTextHash: text("source_text_hash"),
    redactionVersion: text("redaction_version").default("v1"),
    mustHaveResults: jsonb("must_have_results").$type<MustHaveResult[]>().notNull().default([]),
    criterionRatings: jsonb("criterion_ratings").$type<CriterionRatingResult[]>().notNull().default([]),
    answerFeedback: jsonb("answer_feedback").$type<{ questionId: string; prompt: string; feedback: string }[]>().notNull().default([]),
    computedScore: integer("computed_score"), // null when needs_review/manual_only/failed/blocked
    tier: text("tier"), // 'strong_fit' | 'potential_fit' | 'weak_fit' | 'needs_review' | 'manual_only'
    missingEvidence: jsonb("missing_evidence").$type<string[]>().notNull().default([]),
    summary: text("summary"),
    reviewerQuestions: jsonb("reviewer_questions").$type<string[]>().notNull().default([]),
    promptInjectionFlag: boolean("prompt_injection_flag").notNull().default(false),
    promptInjectionNote: text("prompt_injection_note"),
    modelName: text("model_name").notNull(),
    promptVersion: text("prompt_version").notNull(),
    tokensUsed: integer("tokens_used").notNull().default(0),
    costUsdCents: integer("cost_usd_cents").notNull().default(0),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_evaluations_application_created").on(t.applicationId, t.createdAt)]
);

export const overrides = pgTable(
  "overrides",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    linkedEvaluationId: text("linked_evaluation_id").references(() => evaluations.id),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    priorScore: integer("prior_score"),
    newScore: integer("new_score").notNull(),
    priorTier: text("prior_tier"),
    newTier: text("new_tier").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_overrides_application").on(t.applicationId)]
);

export const notes = pgTable(
  "notes",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    category: text("category").notNull().default("review"), // 'review' | 'interview' | 'correction' | 'general'
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_notes_application").on(t.applicationId)]
);

export const stageEvents = pgTable(
  "stage_events",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    fromStage: text("from_stage").notNull(),
    toStage: text("to_stage").notNull(),
    reason: text("reason"),
    recommendation: text("recommendation"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_stage_events_application").on(t.applicationId, t.createdAt)]
);

export interface RefereeResponsePayload {
  declined: boolean;
  declineReason?: string;
  relationshipConfirmed?: string;
  workedTogetherDates?: string;
  rolePerformanceSummary?: string;
  strengths?: string;
  concerns?: string;
  wouldRehire?: "yes" | "with_reservations" | "no" | "unable_to_say";
}

export const referenceRequests = pgTable(
  "reference_requests",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    refereeName: text("referee_name").notNull(),
    refereeRelationship: text("referee_relationship").notNull(),
    refereeEmail: text("referee_email").notNull(),
    refereeLink: text("referee_link"),
    candidatePermissionConfirmed: boolean("candidate_permission_confirmed").notNull().default(false),
    tokenHash: text("token_hash").unique(),
    status: text("status").notNull().default("listed"), // 'listed' | 'sent' | 'completed' | 'declined' | 'revoked' | 'expired'
    sentBy: text("sent_by").references(() => users.id),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    response: jsonb("response").$type<RefereeResponsePayload | null>(),
    aiSummary: text("ai_summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ref_requests_application").on(t.applicationId),
    index("idx_ref_requests_token").on(t.tokenHash),
  ]
);

export const verificationFindings = pgTable(
  "verification_findings",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    claimType: text("claim_type").notNull(), // 'professional_link' | 'certification' | 'employment' | 'portfolio'
    claimText: text("claim_text").notNull(),
    status: text("status").notNull(), // 'verified' | 'partially_verified' | 'unverified' | 'contradicted'
    sourceUrl: text("source_url"),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull().defaultNow(),
    confidence: text("confidence").notNull().default("low"), // 'high' | 'medium' | 'low'
    evidence: text("evidence").notNull(),
    rationale: text("rationale").notNull(),
    humanReviewedBy: text("human_reviewed_by").references(() => users.id),
    humanReviewedAt: timestamp("human_reviewed_at", { withTimezone: true }),
    disputeNote: text("dispute_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_verifications_application").on(t.applicationId)]
);

// ---------------------------------------------------------------------------
// 6. Durable Outbox, Email Messages/Events, Interest Invites, Privacy & Audit
// ---------------------------------------------------------------------------

export const outbox = pgTable(
  "outbox",
  {
    id: text("id").primaryKey(),
    operationKey: text("operation_key").notNull().unique(),
    topic: text("topic").notNull(), // 'scan_document' | 'evaluate_application' | 'verify_claims' | 'send_email' | 'purge_storage_object' | 'cleanup_abandoned'
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(), // opaque IDs only, no raw PII
    generation: integer("generation").notNull().default(1),
    status: text("status").notNull().default("pending"), // 'pending' | 'leased' | 'completed' | 'failed' | 'dead_letter' | 'cancelled'
    dueAt: timestamp("due_at", { withTimezone: true }).notNull().defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    leaseToken: text("lease_token"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    lastError: text("last_error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_outbox_due").on(t.status, t.dueAt),
    index("idx_outbox_status_created").on(t.status, t.createdAt),
  ]
);

export const emailMessages = pgTable(
  "email_messages",
  {
    id: text("id").primaryKey(),
    deliveryKey: text("delivery_key").notNull().unique(),
    applicationId: text("application_id").references(() => applications.id),
    incidentId: text("incident_id"),
    recipientUserId: text("recipient_user_id").references(() => users.id, { onDelete: "set null" }),
    recipientEmail: text("recipient_email").notNull(),
    recipientName: text("recipient_name"),
    templateName: text("template_name").notNull(),
    templateVersion: text("template_version").notNull().default("1.0"),
    subject: text("subject").notNull(),
    htmlBody: text("html_body").notNull(),
    textBody: text("text_body").notNull(),
    variables: jsonb("variables").$type<Record<string, string>>().notNull().default({}),
    headersJson: jsonb("headers_json").$type<Record<string, string> | null>(),
    status: text("status").notNull().default("queued"), // 'queued' | 'sent' | 'delivered' | 'bounced' | 'complained' | 'failed' | 'suppressed'
    providerMessageId: text("provider_message_id"),
    sentBy: text("sent_by").references(() => users.id),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_email_messages_app").on(t.applicationId),
    index("idx_email_messages_recipient").on(t.recipientEmail, t.status),
  ]
);

export const emailEvents = pgTable(
  "email_events",
  {
    id: text("id").primaryKey(),
    emailMessageId: text("email_message_id")
      .notNull()
      .references(() => emailMessages.id, { onDelete: "cascade" }),
    providerEventId: text("provider_event_id").notNull().unique(),
    eventType: text("event_type").notNull(), // 'sent' | 'delivered' | 'bounced' | 'complained' | 'failed'
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_email_events_message").on(t.emailMessageId)]
);

export const interestInvitations = pgTable(
  "interest_invitations",
  {
    id: text("id").primaryKey(),
    interestApplicationId: text("interest_application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    targetPostingId: text("target_posting_id")
      .notNull()
      .references(() => postings.id),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by")
      .notNull()
      .references(() => users.id),
    status: text("status").notNull().default("sent"), // 'sent' | 'used' | 'expired'
    usedApplicationId: text("used_application_id").references(() => applications.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uniq_interest_target_invite").on(t.interestApplicationId, t.targetPostingId)]
);

export const privacyRequests = pgTable("privacy_requests", {
  id: text("id").primaryKey(),
  type: text("type").notNull(), // 'access' | 'correction' | 'withdrawal' | 'deletion' | 'human_review'
  requesterEmail: text("requester_email").notNull(),
  requesterName: text("requester_name"),
  applicationRef: text("application_ref"),
  details: text("details").notNull(),
  verificationTokenHash: text("verification_token_hash").unique(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  status: text("status").notNull().default("pending_verification"), // 'pending_verification' | 'verified' | 'in_progress' | 'completed' | 'rejected'
  ownerId: text("owner_id").references(() => users.id),
  completionEvidence: text("completion_evidence"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    actorId: text("actor_id"),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    prevHash: text("prev_hash"),
    hash: text("hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_audit_entity").on(t.entityType, t.entityId, t.createdAt),
    index("idx_audit_actor_created").on(t.actorId, t.createdAt),
  ]
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const telemetryEvents = pgTable(
  "telemetry_events",
  {
    id: text("id").primaryKey(),
    eventType: text("event_type").notNull(), // 'listing_view' | 'role_open' | 'form_start' | 'upload_ok' | 'upload_fail' | 'validation_fail' | 'submit_commit'
    intakeType: text("intake_type"), // 'application' | 'interest'
    postingId: text("posting_id"),
    source: text("source"),
    metadata: jsonb("metadata").$type<Record<string, string | number | boolean>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_telemetry_type_created").on(t.eventType, t.createdAt)]
);

// ---------------------------------------------------------------------------
// 7. Universal Search History & AI Intelligence / Usage / Quota Tables
// ---------------------------------------------------------------------------

export const searchHistory = pgTable(
  "search_history",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    filtersJson: jsonb("filters_json").$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_search_history_user_created").on(t.userId, t.createdAt)]
);

export const aiModels = pgTable("ai_models", {
  id: text("id").primaryKey(),
  providerModelId: text("provider_model_id").notNull(),
  displayName: text("display_name").notNull(),
  description: text("description").notNull().default(""),
  enabled: boolean("enabled").notNull().default(true),
  inputPricePer1mUsd: doublePrecision("input_price_per_1m_usd").notNull().default(0),
  outputPricePer1mUsd: doublePrecision("output_price_per_1m_usd").notNull().default(0),
  contextWindow: integer("context_window").notNull().default(128000),
  maxOutputTokens: integer("max_output_tokens").notNull().default(4096),
  isTitleModel: boolean("is_title_model").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New conversation"),
    modelId: text("model_id")
      .notNull()
      .references(() => aiModels.id),
    pinned: boolean("pinned").notNull().default(false),
    archived: boolean("archived").notNull().default(false),
    summaryText: text("summary_text"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_conversations_user_updated").on(t.userId, t.pinned, t.updatedAt)]
);

export interface ReportKpiItem {
  label: string;
  value: string | number;
  sublabel?: string;
}

export interface ReportChartSeries {
  label: string;
  value: number;
  secondaryValue?: number;
}

export interface ReportSection {
  type: "text" | "kpis" | "table" | "chart";
  title?: string;
  body?: string;
  kpis?: ReportKpiItem[];
  columns?: string[];
  rows?: Array<Array<string | number | null>>;
  chartType?: "bar" | "line" | "pie";
  series?: ReportChartSeries[];
  valueUnit?: string;
}

export interface ReportSpec {
  title: string;
  summary: string;
  queryType?: string;
  filters?: Record<string, string | number | boolean | null>;
  dataAsOf: string;
  sections: ReportSection[];
}

export const aiReports = pgTable(
  "ai_reports",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => aiConversations.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    specJson: jsonb("spec_json").$type<ReportSpec>().notNull(),
    snapshotJson: jsonb("snapshot_json").$type<Record<string, unknown>>().notNull(),
    filtersJson: jsonb("filters_json").$type<Record<string, unknown>>().notNull().default({}),
    dataAsOf: timestamp("data_as_of", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_reports_user_created").on(t.userId, t.createdAt)]
);

export interface StoredToolCall {
  id: string;
  toolName: string;
  arguments: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
  status: "ok" | "error" | "denied";
  summary?: string;
}

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // 'user' | 'assistant' | 'system'
    content: text("content").notNull(),
    toolCallsJson: jsonb("tool_calls_json").$type<StoredToolCall[]>().notNull().default([]),
    toolResultsJson: jsonb("tool_results_json").$type<Record<string, unknown>[]>().notNull().default([]),
    attachedReportId: text("attached_report_id").references(() => aiReports.id, { onDelete: "set null" }),
    modelId: text("model_id").references(() => aiModels.id),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    totalCostUsd: doublePrecision("total_cost_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_messages_conv_created").on(t.conversationId, t.createdAt)]
);

export interface PlatformInsightItem {
  id: string;
  category:
    | "funnel_health"
    | "bottleneck"
    | "stalled_applications"
    | "requisition_risk"
    | "source_quality"
    | "pos_interest"
    | "communications"
    | "anomaly";
  severity: "critical" | "warning" | "info";
  title: string;
  explanation: string;
  metric?: string;
  linkHref: string;
  linkLabel: string;
}

export const aiInsights = pgTable(
  "ai_insights",
  {
    id: text("id").primaryKey(),
    generatedBy: text("generated_by").references(() => users.id, { onDelete: "set null" }),
    scheduleType: text("schedule_type").notNull().default("on_demand"), // 'on_demand' | 'daily' | 'weekly'
    scopeSummary: text("scope_summary").notNull().default("scoped"),
    summaryText: text("summary_text").notNull(),
    insightsJson: jsonb("insights_json").$type<PlatformInsightItem[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_insights_created").on(t.createdAt)]
);

export const aiToolCalls = pgTable(
  "ai_tool_calls",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => aiConversations.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => aiMessages.id, { onDelete: "set null" }),
    toolName: text("tool_name").notNull(),
    argumentsJson: jsonb("arguments_json").$type<Record<string, unknown>>().notNull().default({}),
    rowCount: integer("row_count").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    status: text("status").notNull().default("ok"), // 'ok' | 'error' | 'denied'
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ai_tool_calls_created").on(t.createdAt),
    index("idx_ai_tool_calls_user").on(t.userId, t.createdAt),
  ]
);

export const aiUsageEvents = pgTable(
  "ai_usage_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => aiConversations.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => aiMessages.id, { onDelete: "set null" }),
    feature: text("feature").notNull(), // 'chat' | 'report' | 'insight' | 'title' | 'search_assist'
    modelId: text("model_id").notNull(),
    providerModelId: text("provider_model_id").notNull(),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    totalTokens: integer("total_tokens").notNull().default(0),
    inputCostUsd: doublePrecision("input_cost_usd").notNull().default(0),
    outputCostUsd: doublePrecision("output_cost_usd").notNull().default(0),
    totalCostUsd: doublePrecision("total_cost_usd").notNull().default(0),
    openaiRequestId: text("openai_request_id"),
    status: text("status").notNull().default("success"), // 'success' | 'error' | 'aborted'
    latencyMs: integer("latency_ms").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ai_usage_events_user_created").on(t.userId, t.createdAt),
    index("idx_ai_usage_events_created").on(t.createdAt),
    index("idx_ai_usage_events_model").on(t.modelId, t.createdAt),
  ]
);

export const aiUserLimits = pgTable("ai_user_limits", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  monthlyTokenLimit: integer("monthly_token_limit"),
  monthlyCostLimitUsd: doublePrecision("monthly_cost_limit_usd"),
  dailyTokenLimit: integer("daily_token_limit"),
  allowedModelsJson: jsonb("allowed_models_json").$type<string[] | null>(),
  isEnabled: boolean("is_enabled").notNull().default(true),
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// 8. AEGIS Security Centre, Step-Up Auth, Fraud Detections & Health Tables
// ---------------------------------------------------------------------------

export const SECURITY_EVENT_TYPES = [
  "failed_login",
  "brute_force",
  "sql_injection",
  "xss_payload",
  "path_traversal",
  "command_injection",
  "ssrf_probe",
  "ddos_flood",
  "rate_limit_exceeded",
  "malicious_upload",
  "malware_detected",
  "suspicious_pdf",
  "csrf_failure",
  "auth_bypass_attempt",
  "privilege_escalation_attempt",
  "idor_attempt",
  "data_exfiltration_suspected",
  "bot_activity",
  "honeypot_triggered",
  "invalid_token",
  "scanner_detected",
  "notification_failure",
  "other",
] as const;

export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];
export type SecuritySeverity = "low" | "medium" | "high" | "critical";
export type SecurityEventStatus = "active" | "acknowledged" | "resolved" | "false_positive" | "blocked";

export const securityEvents = pgTable(
  "security_events",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    severity: text("severity").notNull(),
    ip: text("ip").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    sessionId: text("session_id"),
    userAgent: text("user_agent"),
    method: text("method"),
    path: text("path"),
    matchedRule: text("matched_rule"),
    payloadExcerpt: text("payload_excerpt"),
    geo: jsonb("geo").$type<{ country?: string; city?: string; asn?: string } | null>(),
    status: text("status").notNull().default("active"),
    count: integer("count").notNull().default(1),
    firstSeen: timestamp("first_seen", { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
    handledBy: text("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    notes: text("notes"),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [
    index("idx_sec_events_last_seen").on(t.lastSeen),
    index("idx_sec_events_status_sev").on(t.status, t.severity, t.lastSeen),
    index("idx_sec_events_ip_type").on(t.ip, t.type, t.lastSeen),
    index("idx_sec_events_type").on(t.type, t.lastSeen),
  ]
);

export const blockedIps = pgTable(
  "blocked_ips",
  {
    id: text("id").primaryKey(),
    ipOrCidr: text("ip_or_cidr").notNull(),
    reason: text("reason").notNull(),
    sourceEventId: text("source_event_id").references(() => securityEvents.id, { onDelete: "set null" }),
    createdBy: text("created_by").notNull().default("auto"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    status: text("status").notNull().default("active"), // 'active' | 'expired' | 'unblocked'
    unblockedBy: text("unblocked_by").references(() => users.id, { onDelete: "set null" }),
    unblockedAt: timestamp("unblocked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_blocked_ips_active").on(t.status, t.ipOrCidr),
    index("idx_blocked_ips_expires").on(t.expiresAt),
  ]
);

export const ipAllowlist = pgTable("ip_allowlist", {
  id: text("id").primaryKey(),
  ipOrCidr: text("ip_or_cidr").notNull().unique(),
  label: text("label").notNull(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const securityScans = pgTable(
  "security_scans",
  {
    id: text("id").primaryKey(),
    triggerType: text("trigger_type").notNull().default("manual"),
    status: text("status").notNull().default("pass"), // 'pass' | 'warn' | 'fail'
    postureScore: integer("posture_score").notNull().default(100),
    summary: text("summary").notNull(),
    criticalCount: integer("critical_count").notNull().default(0),
    highCount: integer("high_count").notNull().default(0),
    mediumCount: integer("medium_count").notNull().default(0),
    lowCount: integer("low_count").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    triggeredBy: text("triggered_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("idx_security_scans_started").on(t.startedAt)]
);

export const scanFindings = pgTable(
  "scan_findings",
  {
    id: text("id").primaryKey(),
    scanId: text("scan_id")
      .notNull()
      .references(() => securityScans.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    title: text("title").notNull(),
    severity: text("severity").notNull(),
    status: text("status").notNull().default("warn"),
    remediation: text("remediation").notNull(),
    evidence: text("evidence"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_scan_findings_scan").on(t.scanId)]
);

export const dependencyFindings = pgTable(
  "dependency_findings",
  {
    id: text("id").primaryKey(),
    scanId: text("scan_id").references(() => securityScans.id, { onDelete: "cascade" }),
    packageName: text("package_name").notNull(),
    currentVersion: text("current_version").notNull(),
    vulnerabilityTitle: text("vulnerability_title").notNull(),
    advisoryId: text("advisory_id"),
    severity: text("severity").notNull(),
    fixedVersion: text("fixed_version"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_dep_findings_scan").on(t.scanId, t.severity)]
);

export const serviceHealthChecks = pgTable(
  "service_health_checks",
  {
    id: text("id").primaryKey(),
    serviceName: text("service_name").notNull(),
    status: text("status").notNull(), // 'healthy' | 'degraded' | 'down'
    latencyMs: integer("latency_ms").notNull().default(0),
    details: text("details"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_service_health_name_checked").on(t.serviceName, t.checkedAt)]
);

export const fraudFlags = pgTable(
  "fraud_flags",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id").references(() => applications.id, { onDelete: "cascade" }),
    flagType: text("flag_type").notNull(),
    severity: text("severity").notNull().default("medium"),
    reason: text("reason").notNull(),
    evidenceJson: jsonb("evidence_json").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("open"), // 'open' | 'confirmed_fraud' | 'dismissed'
    reviewedBy: text("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_fraud_flags_status_created").on(t.status, t.createdAt),
    index("idx_fraud_flags_app").on(t.applicationId),
  ]
);

export const stepupChallenges = pgTable(
  "stepup_challenges",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    elevatedUntil: timestamp("elevated_until", { withTimezone: true }),
    ip: text("ip"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_stepup_user_session").on(t.userId, t.sessionId, t.createdAt)]
);

export const aegisSettings = pgTable("aegis_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aegisReports = pgTable(
  "aegis_reports",
  {
    id: text("id").primaryKey(),
    reportType: text("report_type").notNull().default("on_demand"),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    payloadJson: jsonb("payload_json").$type<Record<string, unknown>>().notNull(),
    generatedBy: text("generated_by").references(() => users.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_aegis_reports_created").on(t.createdAt)]
);

// ---------------------------------------------------------------------------
// 11. Applicant Disqualification / Reapply Blocks (Non-Destructive)
// ---------------------------------------------------------------------------

export const applicantReapplyBlocks = pgTable(
  "applicant_reapply_blocks",
  {
    id: text("id").primaryKey(),
    emailNormalised: text("email_normalised").notNull(),
    phoneNormalised: text("phone_normalised"),
    scope: text("scope").notNull().default("posting"), // 'posting' | 'global'
    postingId: text("posting_id").references(() => postings.id, { onDelete: "set null" }),
    requisitionId: text("requisition_id").references(() => requisitions.id, { onDelete: "set null" }),
    sourceApplicationId: text("source_application_id").references(() => applications.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    blockedBy: text("blocked_by").references(() => users.id, { onDelete: "set null" }),
    blockedAt: timestamp("blocked_at", { withTimezone: true }).notNull().defaultNow(),
    liftedBy: text("lifted_by").references(() => users.id, { onDelete: "set null" }),
    liftedAt: timestamp("lifted_at", { withTimezone: true }),
    liftReason: text("lift_reason"),
  },
  (t) => [
    index("idx_reapply_blocks_email").on(t.emailNormalised, t.liftedAt),
    index("idx_reapply_blocks_posting").on(t.postingId, t.liftedAt),
    index("idx_reapply_blocks_source_app").on(t.sourceApplicationId),
  ]
);

// ---------------------------------------------------------------------------
// 12. AEGIS Autonomous AI Defense Decisions (gpt-6-luna)
// ---------------------------------------------------------------------------

export const aegisAiDefenses = pgTable(
  "aegis_ai_defenses",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").references(() => securityEvents.id, { onDelete: "set null" }),
    ip: text("ip").notNull(),
    threatType: text("threat_type").notNull(),
    severity: text("severity").notNull(),
    modelId: text("model_id").notNull().default("luna"),
    providerModelId: text("provider_model_id").notNull().default("gpt-6-luna"),
    assessment: text("assessment").notNull(),
    recommendedAction: text("recommended_action").notNull(),
    actionTaken: text("action_taken").notNull(),
    autoExecuted: boolean("auto_executed").notNull().default(false),
    confidence: integer("confidence").notNull().default(0),
    reasoning: text("reasoning").notNull(),
    immediateStepsJson: jsonb("immediate_steps_json").$type<string[]>().notNull().default([]),
    tokensUsed: integer("tokens_used").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    status: text("status").notNull().default("completed"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_aegis_ai_defenses_created").on(t.createdAt),
    index("idx_aegis_ai_defenses_event").on(t.eventId),
  ]
);

// ---------------------------------------------------------------------------
// 13. AEGIS Correlated Incidents & Hash-Chained Remediation Actions
// ---------------------------------------------------------------------------

export type SecurityIncidentStatus =
  | "open"
  | "contained"
  | "resolved_auto"
  | "needs_manual"
  | "resolved_manual"
  | "false_positive";

export type SecurityIncidentOutcome =
  | "attempt_blocked"
  | "attempt_may_have_succeeded"
  | "unknown";

export type AutoRemediationStatus =
  | "none"
  | "in_progress"
  | "completed"
  | "partial"
  | "failed";

export const securityIncidents = pgTable(
  "security_incidents",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    primaryEventId: text("primary_event_id").references(() => securityEvents.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    severity: text("severity").notNull(),
    status: text("status").notNull().default("open"),
    outcome: text("outcome").notNull().default("unknown"),
    autoRemediationStatus: text("auto_remediation_status").notNull().default("none"),
    sourceIp: text("source_ip").notNull(),
    sourceCountry: text("source_country"),
    targetMethod: text("target_method"),
    targetPath: text("target_path"),
    targetAccountMasked: text("target_account_masked"),
    matchedRule: text("matched_rule"),
    payloadExcerpt: text("payload_excerpt"),
    affectedAssets: jsonb("affected_assets").$type<string[]>().notNull().default([]),
    eventCount: integer("event_count").notNull().default(1),
    firstSeen: timestamp("first_seen", { withTimezone: true }).notNull().defaultNow(),
    lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
    t1NotifiedAt: timestamp("t1_notified_at", { withTimezone: true }),
    t2NotifiedAt: timestamp("t2_notified_at", { withTimezone: true }),
    t3NotifiedAt: timestamp("t3_notified_at", { withTimezone: true }),
    t4DigestNotifiedAt: timestamp("t4_digest_notified_at", { withTimezone: true }),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
    aiSummary: text("ai_summary"),
    verificationSummary: text("verification_summary"),
    handledBy: text("handled_by").references(() => users.id, { onDelete: "set null" }),
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_sec_incidents_ip_type").on(t.sourceIp, t.type, t.lastSeen),
    index("idx_sec_incidents_status_sev").on(t.status, t.severity, t.lastSeen),
    index("idx_sec_incidents_created").on(t.createdAt),
  ]
);

export const securityRemediationActions = pgTable(
  "security_remediation_actions",
  {
    id: text("id").primaryKey(),
    incidentId: text("incident_id")
      .notNull()
      .references(() => securityIncidents.id, { onDelete: "cascade" }),
    eventId: text("event_id").references(() => securityEvents.id, { onDelete: "set null" }),
    actionType: text("action_type").notNull(),
    riskTier: text("risk_tier").notNull().default("low"), // 'low' | 'medium'
    target: text("target").notNull(),
    parametersJson: jsonb("parameters_json").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("executed"), // 'executed' | 'proposed' | 'failed' | 'skipped' | 'rolled_back'
    resultDetail: text("result_detail").notNull().default(""),
    errorMessage: text("error_message"),
    verified: boolean("verified").notNull().default(false),
    verificationNote: text("verification_note"),
    reversible: boolean("reversible").notNull().default(true),
    rollbackInstructions: text("rollback_instructions"),
    rolledBackAt: timestamp("rolled_back_at", { withTimezone: true }),
    rolledBackBy: text("rolled_back_by").references(() => users.id, { onDelete: "set null" }),
    executedBy: text("executed_by").notNull().default("AEGIS AI Responder"),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_sec_remediation_incident").on(t.incidentId, t.executedAt),
    index("idx_sec_remediation_executed").on(t.executedAt),
  ]
);

export const notificationReads = pgTable(
  "notification_reads",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    notificationKey: text("notification_key").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.notificationKey] }),
    index("idx_notification_reads_user_read").on(t.userId, t.readAt),
  ]
);



