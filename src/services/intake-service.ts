import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb, txQuery, withTransaction } from "@/db/client";
import {
  answers,
  applicantReapplyBlocks,
  applicants,
  applications,
  auditLog,
  documents,
  emailMessages,
  interestInvitations,
  outbox,
  postings,
  postingVersions,
  questions,
  referenceRequests,
  submissionAttempts,
  telemetryEvents,
  type AvailabilitySnapshot,
  type CandidateLinks,
  type SourceAttribution,
} from "@/db/schema";
import {
  generateReceiptRef,
  newId,
  normaliseEmail,
  randomToken,
  sha256,
  stableRequestHash,
} from "@/lib/crypto";
import { renderEmailTemplate } from "@/lib/email";
import { putPrivateObject } from "@/lib/storage";
import { validateAndDetectUpload } from "@/lib/documents";
import { computeEffectivePublicStatus, DomainError } from "./jobs-service";
import { scheduleLocalWorkerDrain } from "./worker-service";

const ATTEMPT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const ABANDONED_DOC_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (PRD 5.3)

export async function createSubmissionAttempt(input: {
  postingId: string;
  postingVersionId: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const db = await getDb();

  const pRows = await db.select().from(postings).where(eq(postings.id, input.postingId)).limit(1);
  const posting = pRows[0];
  if (!posting || posting.intakeType === "vendor_brief") {
    throw new DomainError(404, "POSTING_UNAVAILABLE", "This posting is not available.");
  }

  const effective = computeEffectivePublicStatus(posting, now);
  if (effective !== "open") {
    throw new DomainError(
      409,
      effective === "closed" ? "POSTING_CLOSED" : "POSTING_PAUSED",
      effective === "closed"
        ? "Applications have closed for this posting."
        : "Intake is currently paused for this posting."
    );
  }

  if (posting.currentVersionId !== input.postingVersionId) {
    throw new DomainError(
      409,
      "STALE_POSTING_VERSION",
      "This role's questions or terms were updated. Please refresh to view the latest form."
    );
  }

  const attemptId = newId("att");
  const attemptToken = randomToken(32);
  const attemptRef = generateReceiptRef(posting.intakeType === "interest" ? "interest" : "application");
  const expiresAt = new Date(now.getTime() + ATTEMPT_TTL_MS);

  await db.insert(submissionAttempts).values({
    id: attemptId,
    postingId: posting.id,
    postingVersionId: posting.currentVersionId,
    tokenHash: sha256(attemptToken),
    attemptRef,
    status: "open",
    expiresAt,
  });

  await db.insert(telemetryEvents).values({
    id: newId("tel"),
    eventType: "form_start",
    intakeType: posting.intakeType,
    postingId: posting.id,
    metadata: {},
  });

  return {
    attemptId,
    attemptToken,
    attemptRef,
    postingVersionId: posting.currentVersionId,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function uploadAttemptDocument(input: {
  attemptId: string;
  attemptToken: string;
  buffer: Buffer;
  filename: string;
  declaredMime: string;
  clientIp?: string;
}) {
  const db = await getDb();
  const tokenHash = sha256(input.attemptToken);

  const attRows = await db
    .select()
    .from(submissionAttempts)
    .where(and(eq(submissionAttempts.id, input.attemptId), eq(submissionAttempts.tokenHash, tokenHash)))
    .limit(1);
  const attempt = attRows[0];
  if (!attempt || attempt.status !== "open" || attempt.expiresAt <= new Date()) {
    throw new DomainError(401, "INVALID_ATTEMPT", "Submission session is invalid or expired. Please restart.");
  }

  const { detectedMime, sha256Hash, safeFilename } = await validateAndDetectUpload(
    input.buffer,
    input.filename,
    input.declaredMime
  );

  const existingSameHash = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.attemptId, attempt.id),
        eq(documents.sha256, sha256Hash),
        isNull(documents.deletedAt)
      )
    )
    .limit(1);
  if (existingSameHash[0]) {
    return {
      documentId: existingSameHash[0].id,
      filename: existingSameHash[0].originalFilename,
      sizeBytes: existingSameHash[0].sizeBytes,
      detectedMime: existingSameHash[0].detectedMime,
      scanStatus: existingSameHash[0].scanStatus,
    };
  }

  const docId = newId("doc");
  const randomKey = `${newId()}-${sha256Hash.slice(0, 16)}`;
  const quarantineKey = `quarantine/${randomKey}.pdf`;
  const { storageKey } = await putPrivateObject(quarantineKey, input.buffer, detectedMime);

  await withTransaction(async (tx) => {
    // Mark any prior uncommitted upload on this attempt as expired/replaced
    await tx
      .update(documents)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(documents.attemptId, attempt.id), isNull(documents.applicationId), isNull(documents.deletedAt)));

    await tx.insert(documents).values({
      id: docId,
      attemptId: attempt.id,
      applicationId: null,
      storageKey,
      quarantineStorageKey: storageKey,
      cdrApplied: false,
      originalFilename: safeFilename,
      declaredMime: input.declaredMime || detectedMime,
      detectedMime,
      sizeBytes: input.buffer.length,
      sha256: sha256Hash,
      scanStatus: "quarantined",
      expiresAt: new Date(Date.now() + ABANDONED_DOC_TTL_MS),
    });

    await tx.insert(telemetryEvents).values({
      id: newId("tel"),
      eventType: "upload_ok",
      postingId: attempt.postingId,
      metadata: { sizeBytes: input.buffer.length, mime: detectedMime },
    });
  });

  return {
    documentId: docId,
    filename: safeFilename,
    sizeBytes: input.buffer.length,
    detectedMime,
    scanStatus: "quarantined",
  };
}

export interface SubmissionPayload {
  expectedIntakeType: "application" | "interest";
  postingId: string;
  postingVersionId: string;
  attemptId: string;
  attemptToken: string;
  idempotencyKey: string;
  documentId?: string | null;
  fullName: string;
  email: string;
  phone: string;
  city: string;
  country: string;
  availability: AvailabilitySnapshot;
  shortNote: string;
  coverLetter?: string;
  links?: CandidateLinks;
  answers: Record<string, string | number | string[]>;
  referees?: {
    name: string;
    relationship: string;
    email: string;
    link?: string;
    permissionGranted?: boolean;
  }[];
  noticeVersion: string;
  noticeAcknowledged: boolean;
  provisionalAcknowledged?: boolean;
  aiOptOut?: boolean;
  futureContactConsent?: boolean;
  sourceAttribution?: SourceAttribution;
  interestInviteToken?: string;
  now?: Date;
}

export interface NeutralReceiptResponse {
  status: "received";
  intakeType: "application" | "interest";
  postingTitle: string;
  reference: string;
  nextSteps: string;
  timeline: string | null;
}

/**
 * Atomic, idempotent, enumeration-safe submission handler (PRD 5.3, 6.6, 11.1, 12.3 & A06, A07, A08).
 * Returns the exact same 200 OK neutral envelope for fresh commit, idempotent replay, or duplicate email.
 */
export async function submitApplicationOrInterest(
  payload: SubmissionPayload
): Promise<NeutralReceiptResponse> {
  const now = payload.now ?? new Date();
  if (!payload.noticeAcknowledged) {
    throw new DomainError(422, "NOTICE_REQUIRED", "You must acknowledge the recruitment privacy notice before submitting.");
  }

  const reqHash = stableRequestHash({
    postingId: payload.postingId,
    postingVersionId: payload.postingVersionId,
    documentId: payload.documentId ?? null,
    fullName: payload.fullName.trim(),
    email: normaliseEmail(payload.email),
    phone: payload.phone.trim(),
    shortNote: payload.shortNote.trim(),
    answers: payload.answers,
  });

  const result = await withTransaction(async (tx) => {
    // 1. Check idempotency key first (allows safe replay even after posting closes — PRD 11.1!)
    const existingByIdemp = await tx
      .select()
      .from(submissionAttempts)
      .where(
        and(
          eq(submissionAttempts.postingId, payload.postingId),
          eq(submissionAttempts.idempotencyKey, payload.idempotencyKey)
        )
      )
      .limit(1);

    if (existingByIdemp.length > 0) {
      const prev = existingByIdemp[0];
      if (prev.requestHash !== reqHash) {
        throw new DomainError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This idempotency key was already used with different submission data."
        );
      }
      const pVer = await tx
        .select()
        .from(postingVersions)
        .where(eq(postingVersions.id, prev.postingVersionId))
        .limit(1);
      const c = pVer[0]?.publicContent;
      const pRow = await tx.select().from(postings).where(eq(postings.id, prev.postingId)).limit(1);
      const iType = (pRow[0]?.intakeType as "application" | "interest") || payload.expectedIntakeType;

      return {
        receipt: {
          status: "received" as const,
          intakeType: iType,
          postingTitle: c?.title || "Role",
          reference: prev.attemptRef,
          nextSteps:
            iType === "interest"
              ? "This is an expression of interest for a proposed role. If funding is confirmed, QFL may invite you to review final terms and apply."
              : "Our recruitment team will review your CV and responses and contact you by email if you progress.",
          timeline: iType === "interest" ? null : c?.approvedTimeline || null,
        },
        shouldDrain: false,
      };
    }

    // 2. Lock submission attempt FOR UPDATE and validate token + expiry
    const tokenHash = sha256(payload.attemptToken);
    const lockedAttempts = await txQuery<{
      id: string;
      posting_id: string;
      posting_version_id: string;
      token_hash: string;
      attempt_ref: string;
      status: string;
      expires_at: string;
    }>(
      tx,
      sql`SELECT id, posting_id, posting_version_id, token_hash, attempt_ref, status, expires_at
          FROM submission_attempts WHERE id = ${payload.attemptId} FOR UPDATE`
    );
    const attempt = lockedAttempts[0];
    if (
      !attempt ||
      attempt.token_hash !== tokenHash ||
      attempt.posting_id !== payload.postingId ||
      attempt.status !== "open" ||
      new Date(attempt.expires_at) <= now
    ) {
      throw new DomainError(
        401,
        "INVALID_ATTEMPT",
        "Your submission session has expired or was already used. Please reload and try again."
      );
    }

    // 3. Revalidate live posting, intake type, schedule window, and version freshness (A07)
    const pRows = await tx.select().from(postings).where(eq(postings.id, payload.postingId)).limit(1);
    const posting = pRows[0];
    if (!posting || posting.intakeType !== payload.expectedIntakeType) {
      throw new DomainError(
        422,
        "INTAKE_TYPE_MISMATCH",
        `This posting does not accept ${payload.expectedIntakeType} submissions.`
      );
    }

    const effective = computeEffectivePublicStatus(posting, now);
    if (effective !== "open") {
      throw new DomainError(
        409,
        effective === "closed" ? "POSTING_CLOSED" : "POSTING_PAUSED",
        effective === "closed"
          ? "The application deadline has passed and this opening is now closed."
          : "Intake is currently paused for this posting."
      );
    }

    if (posting.currentVersionId !== payload.postingVersionId || attempt.posting_version_id !== posting.currentVersionId) {
      throw new DomainError(
        409,
        "STALE_POSTING_VERSION",
        "Screening questions or role details were updated while you were completing the form. Your draft and uploaded CV are preserved; please review the updated questions before submitting."
      );
    }

    if (posting.intakeType === "interest" && !payload.provisionalAcknowledged) {
      throw new DomainError(
        422,
        "PROVISIONAL_ACK_REQUIRED",
        "Please confirm you understand this proposed POS role is subject to funding and approval."
      );
    }

    // 4. Load posting version + required questions
    const verRows = await tx
      .select()
      .from(postingVersions)
      .where(eq(postingVersions.id, posting.currentVersionId))
      .limit(1);
    const pVer = verRows[0];
    const qRows = await tx
      .select()
      .from(questions)
      .where(eq(questions.postingVersionId, pVer.id))
      .orderBy(questions.position);

    const fieldErrors: Record<string, string> = {};
    if (!payload.fullName.trim()) fieldErrors.fullName = "Full name is required.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email.trim())) fieldErrors.email = "Valid email address is required.";
    if (!payload.phone.trim() || payload.phone.replace(/\D/g, "").length < 7) fieldErrors.phone = "Valid phone number is required.";
    if (!payload.city.trim()) fieldErrors.city = "Current city is required.";
    if (!payload.country.trim()) fieldErrors.country = "Current country is required.";
    if (!payload.shortNote.trim() || payload.shortNote.trim().length < 20) {
      fieldErrors.shortNote = "Please provide a brief note (at least 20 characters) describing relevant experience and outcomes.";
    }

    for (const q of qRows) {
      const val = payload.answers[q.id];
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "") ||
        (Array.isArray(val) && val.length === 0);
      if (q.required && isEmpty) {
        fieldErrors[`answers.${q.id}`] = `Please answer: "${q.prompt}"`;
      } else if (!isEmpty && typeof val === "string" && q.maxLength && val.length > q.maxLength) {
        fieldErrors[`answers.${q.id}`] = `Answer exceeds maximum length of ${q.maxLength} characters.`;
      }
    }

    // 5. Verify CV document ownership (PDF-only CV required)
    let boundDoc: typeof documents.$inferSelect | null = null;
    if (!payload.documentId) {
      fieldErrors.documentId = "Please upload your CV (PDF, up to 5 MB).";
    } else {
      const dRows = await tx
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, payload.documentId),
            eq(documents.attemptId, attempt.id),
            isNull(documents.applicationId),
            isNull(documents.deletedAt)
          )
        )
        .limit(1);
      if (!dRows[0]) {
        fieldErrors.documentId = "Uploaded CV could not be verified for this attempt. Please re-upload.";
      } else {
        boundDoc = dRows[0];
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      throw new DomainError(422, "VALIDATION_FAILED", "Please correct the highlighted fields.", fieldErrors);
    }

    // 6. Optional signed POS interest invitation attribution (EGM #11)
    let originatingInterestId: string | null = null;
    let matchedInviteId: string | null = null;
    if (payload.interestInviteToken && posting.intakeType === "application") {
      const invRows = await tx
        .select()
        .from(interestInvitations)
        .where(
          and(
            eq(interestInvitations.tokenHash, sha256(payload.interestInviteToken)),
            eq(interestInvitations.targetPostingId, posting.id),
            eq(interestInvitations.status, "sent")
          )
        )
        .limit(1);
      if (invRows[0] && invRows[0].expiresAt > now) {
        originatingInterestId = invRows[0].interestApplicationId;
        matchedInviteId = invRows[0].id;
      }
    }

    // 7. Check active disqualification / reapply blocks (non-destructive; never leaks internal reason)
    const normEmail = normaliseEmail(payload.email);
    const activeBlocks = await tx
      .select({
        id: applicantReapplyBlocks.id,
        scope: applicantReapplyBlocks.scope,
        postingId: applicantReapplyBlocks.postingId,
        requisitionId: applicantReapplyBlocks.requisitionId,
      })
      .from(applicantReapplyBlocks)
      .where(
        and(
          eq(applicantReapplyBlocks.emailNormalised, normEmail),
          isNull(applicantReapplyBlocks.liftedAt)
        )
      );
    const matchedBlock = activeBlocks.find(
      (b) =>
        b.scope === "global" ||
        b.postingId === posting.id ||
        (b.requisitionId && posting.requisitionId && b.requisitionId === posting.requisitionId)
    );
    if (matchedBlock) {
      await tx.insert(telemetryEvents).values({
        id: newId("tel"),
        eventType: "reapply_blocked",
        postingId: posting.id,
        metadata: { blockId: matchedBlock.id, scope: matchedBlock.scope },
      });
      throw new DomainError(
        422,
        "SUBMISSION_NOT_ELIGIBLE",
        "We are unable to accept a new submission for this posting at this time. Please contact our recruitment team if you believe this is an error."
      );
    }

    // 7b. Upsert applicant identity (never mutating prior submitted snapshots — PRD 11.1)
    let applicantId: string;
    const existingApplicant = await tx
      .select({ id: applicants.id })
      .from(applicants)
      .where(eq(applicants.normalisedEmail, normEmail))
      .limit(1);
    if (existingApplicant[0]) {
      applicantId = existingApplicant[0].id;
    } else {
      applicantId = newId("cand");
      await tx
        .insert(applicants)
        .values({
          id: applicantId,
          normalisedEmail: normEmail,
          displayName: payload.fullName.trim(),
          phone: payload.phone.trim(),
          city: payload.city.trim(),
          country: payload.country.trim(),
        })
        .onConflictDoNothing();
      const recheck = await tx
        .select({ id: applicants.id })
        .from(applicants)
        .where(eq(applicants.normalisedEmail, normEmail))
        .limit(1);
      applicantId = recheck[0].id;
    }

    // 8. Attempt atomic insert with ON CONFLICT DO NOTHING (NO Postgres 25P02 abort! — EGM #3)
    const applicationId = newId("app");
    const receiptRef = generateReceiptRef(posting.intakeType === "interest" ? "interest" : "application");
    const initialFlags: string[] = [];
    if (payload.availability.canWorkOnSiteEnugu === "uncertain" || payload.availability.canWorkOnSiteEnugu === "no") {
      initialFlags.push("enugu_onsite_check");
    }
    if (payload.availability.canTravelOrShift === "uncertain" || payload.availability.canTravelOrShift === "no") {
      initialFlags.push("shift_or_travel_check");
    }

    const insertedApps = await tx
      .insert(applications)
      .values({
        id: applicationId,
        applicantId,
        postingId: posting.id,
        postingVersionId: pVer.id,
        requisitionId: posting.requisitionId,
        cycle: posting.cycle,
        intakeType: posting.intakeType,
        receiptRef,
        contactSnapshot: {
          fullName: payload.fullName.trim(),
          email: payload.email.trim(),
          phone: payload.phone.trim(),
          city: payload.city.trim(),
          country: payload.country.trim(),
        },
        availability: payload.availability,
        shortNote: payload.shortNote.trim(),
        coverLetter: payload.coverLetter?.trim() || null,
        links: payload.links || {},
        sourceAttribution: payload.sourceAttribution || {},
        stage: "new",
        originatingInterestId,
        aiOptOut: Boolean(payload.aiOptOut),
        futureContactConsent: Boolean(payload.futureContactConsent),
        provisionalAcknowledged: Boolean(payload.provisionalAcknowledged),
        noticeVersion: payload.noticeVersion,
        noticeAcceptedAt: now,
        effectiveTier: payload.aiOptOut ? "manual_only" : null,
        flags: initialFlags,
      })
      .onConflictDoNothing()
      .returning();

    const c = pVer.publicContent;
    const isDuplicate = insertedApps.length === 0;

    if (isDuplicate) {
      // Fetch existing active application reference privately to email the candidate (never expose in HTTP response!)
      const existingApps = await tx
        .select({ id: applications.id, receiptRef: applications.receiptRef })
        .from(applications)
        .where(
          and(
            eq(applications.postingId, posting.id),
            eq(applications.cycle, posting.cycle),
            eq(applications.intakeType, posting.intakeType),
            eq(applications.applicantId, applicantId),
            isNull(applications.deletedAt)
          )
        )
        .limit(1);

      await tx
        .update(submissionAttempts)
        .set({
          status: "duplicate_neutral",
          idempotencyKey: payload.idempotencyKey,
          requestHash: reqHash,
        })
        .where(eq(submissionAttempts.id, attempt.id));

      // Queue private duplicate receipt email with the committed reference
      if (existingApps[0]) {
        const rendered = renderEmailTemplate("duplicate_receipt", {
          candidateName: payload.fullName.trim(),
          role: c.title,
          reference: existingApps[0].receiptRef,
        });
        const emailId = newId("mail");
        const deliveryKey = `dup:${existingApps[0].id}:${attempt.id}`;
        await tx.insert(emailMessages).values({
          id: emailId,
          deliveryKey,
          applicationId: existingApps[0].id,
          recipientEmail: normEmail,
          recipientName: payload.fullName.trim(),
          templateName: rendered.templateName,
          templateVersion: rendered.templateVersion,
          subject: rendered.subject,
          htmlBody: rendered.htmlBody,
          textBody: rendered.textBody,
          variables: rendered.variables,
          status: "queued",
        });
        await tx.insert(outbox).values({
          id: newId("obx"),
          operationKey: `email:${deliveryKey}`,
          topic: "send_email",
          payload: { emailMessageId: emailId },
          status: "pending",
          dueAt: now,
        });
      }

      // Indistinguishable 200 OK neutral envelope (zero enumeration!)
      return {
        receipt: {
          status: "received" as const,
          intakeType: posting.intakeType as "application" | "interest",
          postingTitle: c.title,
          reference: attempt.attempt_ref,
          nextSteps:
            posting.intakeType === "interest"
              ? "This is an expression of interest for a proposed role. If funding is confirmed, QFL may invite you to review final terms and apply."
              : "Our recruitment team will review your CV and responses and contact you by email if you progress.",
          timeline: posting.intakeType === "interest" ? null : c.approvedTimeline || null,
        },
        shouldDrain: true,
      };
    }

    // 9. Fresh committed submission: bind document, save answers & referees, queue email + scan
    await tx
      .update(submissionAttempts)
      .set({
        status: "committed",
        idempotencyKey: payload.idempotencyKey,
        requestHash: reqHash,
        committedApplicationId: applicationId,
      })
      .where(eq(submissionAttempts.id, attempt.id));

    if (boundDoc) {
      await tx
        .update(documents)
        .set({
          applicationId,
          expiresAt: null, // Never delete a file with a committed association (PRD 5.3)
          updatedAt: now,
        })
        .where(eq(documents.id, boundDoc.id));
    }

    for (const q of qRows) {
      const val = payload.answers[q.id];
      if (val === undefined || val === null || val === "") continue;
      await tx.insert(answers).values({
        id: newId("ans"),
        applicationId,
        questionId: q.id,
        questionPromptSnapshot: q.prompt,
        answerValue: val,
      });
    }

    if (payload.referees && payload.referees.length > 0) {
      for (const ref of payload.referees.slice(0, 3)) {
        if (!ref.name.trim() || !ref.email.trim()) continue;
        await tx.insert(referenceRequests).values({
          id: newId("ref"),
          applicationId,
          refereeName: ref.name.trim(),
          refereeRelationship: ref.relationship.trim() || "Professional referee",
          refereeEmail: normaliseEmail(ref.email),
          refereeLink: ref.link?.trim() || null,
          candidatePermissionConfirmed: Boolean(ref.permissionGranted),
          status: "listed",
        });
      }
    }

    if (matchedInviteId) {
      await tx
        .update(interestInvitations)
        .set({ status: "used", usedApplicationId: applicationId })
        .where(eq(interestInvitations.id, matchedInviteId));
    }

    // Queue acknowledgement email
    const tplName = posting.intakeType === "interest" ? "interest_registered" : "application_received";
    const rendered = renderEmailTemplate(tplName, {
      candidateName: payload.fullName.trim(),
      role: c.title,
      reference: receiptRef,
      timelineNote: c.approvedTimeline ? `\n\n${c.approvedTimeline}` : "",
    });
    const emailId = newId("mail");
    const deliveryKey = `ack:${applicationId}`;
    await tx.insert(emailMessages).values({
      id: emailId,
      deliveryKey,
      applicationId,
      recipientEmail: normEmail,
      recipientName: payload.fullName.trim(),
      templateName: rendered.templateName,
      templateVersion: rendered.templateVersion,
      subject: rendered.subject,
      htmlBody: rendered.htmlBody,
      textBody: rendered.textBody,
      variables: rendered.variables,
      status: "queued",
    });

    await tx.insert(outbox).values({
      id: newId("obx"),
      operationKey: `email:${deliveryKey}`,
      topic: "send_email",
      payload: { emailMessageId: emailId },
      status: "pending",
      dueAt: now,
    });

    if (boundDoc) {
      await tx.insert(outbox).values({
        id: newId("obx"),
        operationKey: `scan:${boundDoc.id}`,
        topic: "scan_document",
        payload: { documentId: boundDoc.id, applicationId },
        status: "pending",
        dueAt: now,
      });
    }

    await tx.insert(telemetryEvents).values({
      id: newId("tel"),
      eventType: "submit_commit",
      intakeType: posting.intakeType,
      postingId: posting.id,
      source: payload.sourceAttribution?.utmSource || "direct",
      metadata: { aiOptOut: Boolean(payload.aiOptOut) },
    });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: null,
      actorRole: "candidate",
      action: posting.intakeType === "interest" ? "interest:submitted" : "application:submitted",
      entityType: "application",
      entityId: applicationId,
      metadata: { postingId: posting.id, intakeType: posting.intakeType, aiOptOut: Boolean(payload.aiOptOut) },
    });

    return {
      receipt: {
        status: "received" as const,
        intakeType: posting.intakeType as "application" | "interest",
        postingTitle: c.title,
        reference: attempt.attempt_ref,
        nextSteps:
          posting.intakeType === "interest"
            ? "This is an expression of interest for a proposed role. If funding is confirmed, QFL may invite you to review final terms and apply."
            : "Our recruitment team will review your CV and responses and contact you by email if you progress.",
        timeline: posting.intakeType === "interest" ? null : c.approvedTimeline || null,
      },
      shouldDrain: true,
    };
  });

  if (result.shouldDrain) {
    scheduleLocalWorkerDrain();
  }

  return result.receipt;
}
