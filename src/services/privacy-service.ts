import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, txQuery, withTransaction } from "@/db/client";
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
} from "@/db/schema";
import { newId, normaliseEmail, randomToken, sha256 } from "@/lib/crypto";
import { renderEmailTemplate } from "@/lib/email";
import { getAppOrigin } from "@/lib/env";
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
  const rows = await db
    .select()
    .from(privacyRequests)
    .where(eq(privacyRequests.verificationTokenHash, sha256(token)))
    .limit(1);
  const pr = rows[0];
  if (!pr) return { verified: false };

  if (pr.status === "pending_verification") {
    await db
      .update(privacyRequests)
      .set({ status: "verified", verifiedAt: new Date(), updatedAt: new Date() })
      .where(eq(privacyRequests.id, pr.id));
  }
  return { verified: true, requestId: pr.id, type: pr.type };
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
  let purgedStorageKeys: string[] = [];
  let deletedApplicationIds: string[] = [];

  await withTransaction(async (tx) => {
    let targetAppIds: string[] = [];
    let applicantIdsToCheck = new Set<string>();

    if (input.applicationId) {
      targetAppIds = [input.applicationId];
    } else if (input.privacyRequestId) {
      const prRows = await tx
        .select()
        .from(privacyRequests)
        .where(eq(privacyRequests.id, input.privacyRequestId))
        .limit(1);
      const pr = prRows[0];
      if (!pr) throw new DomainError(404, "PRIVACY_REQUEST_NOT_FOUND", "Privacy request not found.");

      const candRows = await tx
        .select({ id: applicants.id })
        .from(applicants)
        .where(eq(applicants.normalisedEmail, normaliseEmail(pr.requesterEmail)));
      const candIds = candRows.map((c) => c.id);
      if (candIds.length > 0) {
        const appRows = await tx
          .select({ id: applications.id })
          .from(applications)
          .where(and(inArray(applications.applicantId, candIds), isNull(applications.deletedAt)));
        targetAppIds = appRows.map((a) => a.id);
      }
    }

    for (const appId of targetAppIds) {
      // Lock application row FOR UPDATE (serializes against worker Phase 3 commit — EGM #2)
      const locked = await txQuery<{ id: string; applicant_id: string }>(
        tx,
        sql`SELECT id, applicant_id FROM applications WHERE id = ${appId} FOR UPDATE`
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
