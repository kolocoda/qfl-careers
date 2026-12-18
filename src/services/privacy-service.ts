import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, txQuery, withTransaction, type AppDb } from "@/db/client";
import {
  answers,
  applicants,
  applications,
  auditLog,
  documents,
  emailMessages,
  evaluations,
  notes,
  outbox,
  overrides,
  privacyRequests,
  referenceRequests,
  verificationFindings,
  stageEvents,
  systemSettings,
} from "@/db/schema";
import { newId, normaliseEmail, randomToken, sha256 } from "@/lib/crypto";
import { renderEmailTemplate } from "@/lib/email";
import { getAppOrigin, getAiConversationRetentionDays } from "@/lib/env";
import type { StaffSession } from "@/lib/auth";
import { DomainError } from "./jobs-service";
import { scheduleLocalWorkerDrain } from "./worker-service";

export async function createPublicPrivacyRequest(input: {
  type: "access" | "correction" | "withdrawal" | "deletion" | "human_review";
  requesterEmail: string;
  requesterName?: string;
  applicationRef?: string;
  details: string;
}) {
  const email = normaliseEmail(input.requesterEmail);
  const rawToken = randomToken(24);
  const reqId = newId("priv");
  const verifyUrl = `${getAppOrigin()}/privacy?verify=${rawToken}`;

  const rendered = renderEmailTemplate("privacy_verification", {
    requesterName: input.requesterName?.trim() || "Applicant",
    requestType: input.type.replace("_", " "),
    verifyUrl,
  });

  await withTransaction(async (tx) => {
    await tx.insert(privacyRequests).values({
      id: reqId,
      type: input.type,
      requesterEmail: email,
      requesterName: input.requesterName?.trim() || null,
      applicationRef: input.applicationRef?.trim() || null,
      details: input.details.trim(),
      verificationTokenHash: sha256(rawToken),
      status: "pending_verification",
    });

    const emailId = newId("mail");
    const deliveryKey = `priv_verify:${reqId}`;
    await tx.insert(emailMessages).values({
      id: emailId,
      deliveryKey,
      recipientEmail: email,
      recipientName: input.requesterName?.trim() || null,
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
      dueAt: new Date(),
    });
  });

  scheduleLocalWorkerDrain();
  // Neutral response without revealing whether an email exists in the DB (EGM #4)
  return {
    status: "verification_sent",
    requestId: reqId,
    message:
      "If records exist for this email address, we have sent a confirmation link to verify your privacy request.",
  };
}

export async function verifyPrivacyRequestByToken(token: string) {
  const db = await getDb();
  const [request] = await db.update(privacyRequests)
    .set({ status: "verified", verifiedAt: new Date(), verificationTokenHash: null, updatedAt: new Date() })
    .where(and(eq(privacyRequests.verificationTokenHash, sha256(token)), eq(privacyRequests.status, "pending_verification")))
    .returning();
  return request ? { verified: true, requestId: request.id, type: request.type } : { verified: false };
}

/**
 * Executes complete, race-safe NDPA 2023 privacy deletion for an application or applicant (A16 & EGM #2):
 * - Locks application rows FOR UPDATE before setting deleted_at so concurrent workers abort.
 * - Scrubs all PII columns, answers, evaluations, notes, overrides, verification findings,
 *   reference responses/tokens, email bodies, and document text.
 * - Cancels all pending outbox jobs for the application and enqueues PII-free purge_storage_object.
 * - Anonymizes applicant identity if no other active applications remain.
 */
export async function executeAuthorisedPrivacyDeletion(input: {
  applicationId?: string;
  privacyRequestId?: string;
  reason?: string;
  actor: StaffSession;
}) {
  const now = new Date();
  if (input.actor.role !== "admin" || Boolean(input.applicationId) === Boolean(input.privacyRequestId)) {
    throw new DomainError(403, "INVALID_ERASURE", "An administrator must select exactly one deletion target.");
  }
  let purgedStorageKeys: string[] = [];
  let deletedApplicationIds: string[] = [];

  await withTransaction(async (tx) => {
    let targetAppIds: string[] = [];

    if (input.applicationId) {
      targetAppIds = [input.applicationId];
    } else if (input.privacyRequestId) {
      const prRows = await tx
        .select()
        .from(privacyRequests)
        .where(eq(privacyRequests.id, input.privacyRequestId))
        .for("update");
      const pr = prRows[0];
      if (!pr) throw new DomainError(404, "PRIVACY_REQUEST_NOT_FOUND", "Privacy request not found.");

      if (pr.type !== "deletion" || pr.status !== "verified" || !pr.verifiedAt) {
        throw new DomainError(409, "UNVERIFIED_DELETION", "Select a verified, open deletion request.");
      }

      const candRows = await tx
        .select({ id: applicants.id })
        .from(applicants)
        .where(eq(applicants.normalisedEmail, normaliseEmail(pr.requesterEmail)));
      const candIds = candRows.map((c) => c.id);
      if (candIds.length > 0) {
        const appRows = await tx
          .select({ id: applications.id })
          .from(applications)
          .where(and(inArray(applications.applicantId, candIds), isNull(applications.deletedAt),
            pr.applicationRef ? sql`lower(${applications.receiptRef}) = lower(${pr.applicationRef})` : undefined));
        targetAppIds = appRows.map((a) => a.id);
      }
      if (!targetAppIds.length) {
        throw new DomainError(409, "NO_ERASURE_MATCH", "No current record matches this email and reference.");
      }
    }

    const result = await eraseApplications(tx, targetAppIds, now);
    deletedApplicationIds = result.deletedApplicationIds;
    purgedStorageKeys = result.purgedStorageKeys;

    if (input.privacyRequestId) {
      await tx
        .update(privacyRequests)
        .set({
          status: "completed",
          ownerId: input.actor.userId,
          completionEvidence: `Deleted ${deletedApplicationIds.length} application(s) and queued ${purgedStorageKeys.length} file purge(s) at ${now.toISOString()}.`,
          completedAt: now,
          updatedAt: now,
        })
        .where(eq(privacyRequests.id, input.privacyRequestId));
    }

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "privacy:execute_deletion",
      entityType: input.privacyRequestId ? "privacy_request" : "application",
      entityId: input.privacyRequestId || input.applicationId || "batch",
      metadata: {
        deletedApplicationsCount: deletedApplicationIds.length,
        purgedDocumentsCount: purgedStorageKeys.length,
        reason: input.reason || "NDPA deletion request",
      },
    });
  });

  scheduleLocalWorkerDrain();
  return {
    deletedApplicationIds,
    purgedStorageKeys,
  };
}

async function eraseApplications(tx: AppDb, targetAppIds: string[], now: Date) {
  const applicantIdsToCheck = new Set<string>();
  const purgedStorageKeys: string[] = [];
  const deletedApplicationIds: string[] = [];
  for (const appId of targetAppIds) {
    // Lock application row FOR UPDATE (serializes against worker Phase 3 commit — EGM #2)
    const locked = await txQuery<{ id: string; applicant_id: string }>(
      tx,
      sql`SELECT id, applicant_id FROM applications WHERE id = ${appId} AND deleted_at IS NULL FOR UPDATE`
    );
    if (!locked[0]) continue;
    applicantIdsToCheck.add(locked[0].applicant_id);
    deletedApplicationIds.push(appId);

    // Mark deleted & scrub all inline PII on applications
    await tx
      .update(applications)
      .set({
        contactSnapshot: {
          fullName: "[REDACTED]",
          email: "redacted@deleted.invalid",
          phone: "[REDACTED]",
          city: "[REDACTED]",
          country: "[REDACTED]",
        },
        shortNote: "[REDACTED]",
        coverLetter: null,
        links: {},
        tags: [],
        sourceAttribution: {},
        futureContactConsent: false,
        availability: { startDate: "[REDACTED]", canWorkOnSiteEnugu: "uncertain" },
        effectiveScore: null,
        effectiveTier: null,
        overrideScore: null,
        overrideTier: null,
        deletedAt: now,
        updatedAt: now,
      })
      .where(eq(applications.id, appId));

    // Remove derived & submitted PII records
    await tx.delete(answers).where(eq(answers.applicationId, appId));
    await tx.delete(evaluations).where(eq(evaluations.applicationId, appId));
    await tx.delete(notes).where(eq(notes.applicationId, appId));
    await tx.delete(overrides).where(eq(overrides.applicationId, appId));
    await tx.delete(verificationFindings).where(eq(verificationFindings.applicationId, appId));

    await tx.update(stageEvents).set({ reason: null, recommendation: null }).where(eq(stageEvents.applicationId, appId));

    // Revoke open reference requests & scrub referee PII/responses
    await tx
      .update(referenceRequests)
      .set({
        refereeName: "[REDACTED]",
        refereeEmail: "redacted@deleted.invalid",
        refereeLink: null,
        tokenHash: null,
        status: "revoked",
        response: null,
        aiSummary: null,
      })
      .where(eq(referenceRequests.applicationId, appId));

    // Scrub candidate email bodies/recipients
    await tx
      .update(emailMessages)
      .set({
        recipientEmail: "redacted@deleted.invalid",
        recipientName: "[REDACTED]",
        subject: "[REDACTED]",
        htmlBody: "[REDACTED]",
        textBody: "[REDACTED]",
        variables: {},
        status: "suppressed",
        updatedAt: now,
      })
      .where(eq(emailMessages.applicationId, appId));

    // Collect document storage keys, scrub extracted text & parsed profiles
    const docRows = await tx.select().from(documents).where(eq(documents.applicationId, appId));
    for (const d of docRows) {
      purgedStorageKeys.push(d.storageKey);
      await tx
        .update(documents)
        .set({
          originalFilename: "redacted",
          extractedText: null,
          redactedText: null,
          parsedProfile: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(documents.id, d.id));

      await tx
        .insert(outbox)
        .values({
          id: newId("obx"),
          operationKey: `purge_blob:${d.id}`,
          topic: "purge_storage_object",
          payload: { storageKey: d.storageKey },
          status: "pending",
          dueAt: now,
        })
        .onConflictDoNothing();
    }

    // Cancel any queued/failed worker jobs referencing this application
    await txQuery(
      tx,
      sql`UPDATE outbox SET status = 'cancelled', lease_token = NULL, lease_until = NULL
          WHERE status IN ('pending', 'failed', 'leased')
          AND (payload->>'applicationId' = ${appId})`
    );
  }

  // Anonymize applicant record if no active applications remain
  for (const applicantId of applicantIdsToCheck) {
    const remaining = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.applicantId, applicantId), isNull(applications.deletedAt)))
      .limit(1);
    if (remaining.length === 0) {
      await tx
        .update(applicants)
        .set({
          normalisedEmail: `redacted:${applicantId}@deleted.invalid`,
          displayName: "[REDACTED]",
          phone: "[REDACTED]",
          city: "[REDACTED]",
          country: "[REDACTED]",
          privacyStatus: "deleted",
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(applicants.id, applicantId));
    }
  }

  return { deletedApplicationIds, purgedStorageKeys };
}

// Only completed decisions and closed interest campaigns start a retention clock.
// A missing decision date or a reopened role must never expire a live application.
export async function processRetentionBatch(apply = false) {
  return withTransaction(async tx => {
    const settings = new Map((await tx.select().from(systemSettings)).map(row => [row.key, row.value]));
    const period = (key: string, fallback: number, min: number, max: number) => {
      const n = Number(settings.get(key) ?? fallback);
      if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid retention period for ${key}`);
      return n;
    };
    const applicationMonths = period("retention_months_application", 12, 1, 1200);
    const interestMonths = period("retention_months_interest", 12, 1, 1200);
    const chatDays = period("ai_conversation_retention_days", getAiConversationRetentionDays(), 7, 36500);
    const eligible = await txQuery<{id: string}>(tx, sql`
      SELECT a.id FROM applications a JOIN postings p ON p.id = a.posting_id
      WHERE a.deleted_at IS NULL AND (
        (a.intake_type = 'application' AND a.stage IN ('hired','rejected','withdrawn','declined')
          AND (SELECT max(e.created_at) FROM stage_events e WHERE e.application_id = a.id AND e.to_stage = a.stage)
              + make_interval(months => ${applicationMonths}::int) <= now())
        OR (a.intake_type = 'interest' AND p.state IN ('closed','withdrawn','archived','open','scheduled')
          AND coalesce(p.closes_at, CASE WHEN p.state IN ('closed','withdrawn','archived') THEN p.updated_at END)
              + make_interval(months => ${interestMonths}::int) <= now()
          AND a.created_at + make_interval(months => ${interestMonths}::int) <= now())
      ) ORDER BY a.id LIMIT 10 FOR UPDATE OF a, p SKIP LOCKED
    `);
    const chats = await txQuery<{id: string}>(tx, sql`
      SELECT id FROM ai_conversations WHERE updated_at + make_interval(days => ${chatDays}::int) <= now()
      ORDER BY updated_at LIMIT 25 FOR UPDATE SKIP LOCKED
    `);
    const counts = { applications: eligible.length, conversations: chats.length };
    if (apply && (eligible.length || chats.length)) {
      await eraseApplications(tx, eligible.map(row => row.id), new Date());
      if (chats.length) {
        await txQuery(tx, sql`DELETE FROM ai_conversations WHERE id IN (${sql.join(chats.map(row => sql`${row.id}`), sql`, `)})`);
      }
      await tx.insert(auditLog).values({
        id: newId("aud"), actorRole: "system", action: "privacy:retention",
        entityType: "retention", entityId: newId("batch"), metadata: counts,
      });
    }
    return { ...counts, applied: apply };
  });
}
