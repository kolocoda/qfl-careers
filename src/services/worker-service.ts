import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { after } from "next/server";
import { getDb, rawQuery, txQuery, withTransaction } from "@/db/client";
import {
  aegisSettings,
  answers,
  applications,
  auditLog,
  documents,
  emailMessages,
  evaluations,
  fraudFlags,
  outbox,
  questions,
  requisitions,
  rubricVersions,
  submissionAttempts,
  systemSettings,
  verificationFindings,
} from "@/db/schema";
import { newId, randomToken, sha256 } from "@/lib/crypto";
import { dispatchEmailMessage } from "@/lib/email";
import { deletePrivateObject, getPrivateObject, putPrivateObject } from "@/lib/storage";
import { redactPiiForAi, scanAndExtractDocument } from "@/lib/documents";
import { emitSecurityEvent } from "./security-events-service";
import { runAiEvaluation } from "@/lib/ai/evaluator";
import { isAutoRunWorkerEnabled } from "@/lib/env";
import { isSafePublicHttpsUrl } from "@/lib/security/url-safety";

const LEASE_DURATION_MS = 60_000;

interface ClaimedJob {
  id: string;
  operationKey: string;
  topic: string;
  payload: Record<string, unknown>;
  generation: number;
  leaseToken: string;
  attempts: number;
  maxAttempts: number;
}

/**
 * Phase 1: Short transaction recovering expired leases and claiming due outbox tasks
 * using FOR UPDATE SKIP LOCKED + conditional optimistic fencing (safe for concurrent Neon workers).
 */
async function claimDueOutboxJobs(limit: number, emailJobId?: string): Promise<ClaimedJob[]> {
  return withTransaction(async (tx) => {
    const now = new Date();
    // Recover expired leases
    await tx
      .update(outbox)
      .set({ status: "failed", leaseToken: null, leaseUntil: null })
      .where(and(eq(outbox.status, "leased"), lte(outbox.leaseUntil, now),
        emailJobId ? eq(outbox.id, emailJobId) : undefined));

    const dueRows = await txQuery<{
      id: string;
      operation_key: string;
      topic: string;
      payload: Record<string, unknown>;
      generation: number;
      attempts: number;
      max_attempts: number;
      started_at: string | null;
    }>(
      tx,
      sql`SELECT id, operation_key, topic, payload, generation, attempts, max_attempts, started_at
          FROM outbox
          WHERE status IN ('pending', 'failed') AND due_at <= ${now.toISOString()}::timestamptz
          ${emailJobId ? sql`AND id = ${emailJobId} AND topic = 'send_email'` : sql``}
          ORDER BY due_at ASC
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED`
    );

    const claimed: ClaimedJob[] = [];
    const leaseUntil = new Date(Date.now() + LEASE_DURATION_MS);

    for (const row of dueRows) {
      if (row.attempts >= row.max_attempts) {
        await tx
          .update(outbox)
          .set({ status: "dead_letter", leaseToken: null, leaseUntil: null })
          .where(eq(outbox.id, row.id));
        continue;
      }
      const leaseToken = randomToken(16);
      const nextGen = row.generation + 1;
      const nextAttempts = row.attempts + 1;

      const updated = await tx
        .update(outbox)
        .set({
          status: "leased",
          leaseToken,
          leaseUntil,
          generation: nextGen,
          attempts: nextAttempts,
          startedAt: row.started_at ? new Date(row.started_at) : now,
        })
        .where(and(eq(outbox.id, row.id), eq(outbox.generation, row.generation)))
        .returning();

      if (updated.length === 1) {
        claimed.push({
          id: row.id,
          operationKey: row.operation_key,
          topic: row.topic,
          payload: row.payload,
          generation: nextGen,
          leaseToken,
          attempts: nextAttempts,
          maxAttempts: row.max_attempts,
        });
      }
    }

    return claimed;
  });
}

async function fenceCompleteInTx(tx: Parameters<Parameters<typeof withTransaction>[0]>[0], job: ClaimedJob): Promise<boolean> {
  const updated = await tx
    .update(outbox)
    .set({ status: "completed", leaseToken: null, leaseUntil: null, lastError: null, completedAt: new Date() })
    .where(and(eq(outbox.id, job.id), eq(outbox.leaseToken, job.leaseToken)))
    .returning();
  return updated.length === 1;
}

async function markJobComplete(job: ClaimedJob): Promise<void> {
  await withTransaction(async (tx) => {
    await tx
      .update(outbox)
      .set({
        status: "completed",
        leaseToken: null,
        leaseUntil: null,
        lastError: null,
        completedAt: new Date(),
      })
      .where(and(eq(outbox.id, job.id), eq(outbox.leaseToken, job.leaseToken)));
  });
}

async function markJobFailed(job: ClaimedJob, errorMessage: string): Promise<void> {
  const exhausted = job.attempts >= job.maxAttempts;
  const backoffSeconds = Math.min(300, Math.pow(2, job.attempts) * 5);
  const nextDue = new Date(Date.now() + backoffSeconds * 1000);

  await withTransaction(async (tx) => {
    await tx
      .update(outbox)
      .set({
        status: exhausted ? "dead_letter" : "failed",
        leaseToken: null,
        leaseUntil: null,
        dueAt: exhausted ? new Date() : nextDue,
        lastError: errorMessage.slice(0, 500),
      })
      .where(and(eq(outbox.id, job.id), eq(outbox.leaseToken, job.leaseToken)));
  });

  // Escalate dead-lettered AEGIS security emails via secondary webhook + AEGIS notification_failure event
  if (exhausted && job.topic === "send_email" && typeof job.payload.emailMessageId === "string") {
    try {
      const db = await getDb();
      const [msg] = await db
        .select({
          id: emailMessages.id,
          templateName: emailMessages.templateName,
          incidentId: emailMessages.incidentId,
          subject: emailMessages.subject,
        })
        .from(emailMessages)
        .where(eq(emailMessages.id, job.payload.emailMessageId))
        .limit(1);

      if (msg) {
        await db
          .update(emailMessages)
          .set({
            status: "failed",
            errorMessage: errorMessage.slice(0, 400),
            updatedAt: new Date(),
          })
          .where(eq(emailMessages.id, msg.id));

        if (msg.templateName.startsWith("aegis_")) {
          emitSecurityEvent({
            type: "notification_failure",
            severity: "high",
            ip: "127.0.0.1",
            method: "POST",
            path: "/internal/email-dispatcher",
            matchedRule: `dead_letter:${msg.templateName}`,
            payloadExcerpt: `Security alert ${msg.id} failed after ${job.attempts} attempts: ${errorMessage.slice(0, 140)}`,
          });

          const [notifSetting] = await db
            .select()
            .from(aegisSettings)
            .where(eq(aegisSettings.key, "aegis_notifications"))
            .limit(1);
          const cfg = (notifSetting?.value || {}) as { webhookUrl?: string };
          const webhookUrl = cfg.webhookUrl?.trim() || process.env.AEGIS_ALERT_WEBHOOK_URL?.trim();
          if (webhookUrl && isSafePublicHttpsUrl(webhookUrl)) {
            await fetch(webhookUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                text: `[AEGIS NOTIFICATION FAILURE] Email ${msg.templateName} (${msg.subject}) dead-lettered after ${job.attempts} attempts. Error: ${errorMessage.slice(0, 160)}`,
                incidentId: msg.incidentId,
                template: msg.templateName,
              }),
              signal: AbortSignal.timeout(4000),
            }).catch(() => {});
          }
        }
      }
    } catch {
      // Never crash worker loop during failure escalation
    }
  }
}

async function handleScanDocument(job: ClaimedJob): Promise<void> {
  const documentId = String(job.payload.documentId || "");
  const db = await getDb();
  const docRows = await db.select().from(documents).where(eq(documents.id, documentId)).limit(1);
  const doc = docRows[0];
  if (!doc || doc.deletedAt) {
    await markJobComplete(job);
    return;
  }

  // Phase 2: Read private object & run scan/extraction outside DB transaction
  const buffer = await getPrivateObject(doc.storageKey);
  if (!buffer) {
    await markJobFailed(job, "Private storage object missing");
    return;
  }

  const scan = await scanAndExtractDocument(buffer, doc.detectedMime);

  // If clean and CDR produced a reconstructed PDF, store the clean copy privately and drop raw quarantine file
  let cleanStorageKey = doc.storageKey;
  let cleanSizeBytes = doc.sizeBytes;
  if (scan.scanStatus === "clean" && scan.cleanPdfBuffer) {
    const cleanHash = sha256(scan.cleanPdfBuffer);
    const targetCleanKey = `cv/${newId()}-${cleanHash.slice(0, 16)}.pdf`;
    const uploaded = await putPrivateObject(targetCleanKey, scan.cleanPdfBuffer, "application/pdf");
    cleanStorageKey = uploaded.storageKey;
    cleanSizeBytes = scan.cleanPdfBuffer.length;
    if (doc.quarantineStorageKey && process.env.KEEP_UPLOAD_QUARANTINE !== "true") {
      await deletePrivateObject(doc.quarantineStorageKey).catch(() => {});
    }
  } else if (scan.threatCategory) {
    emitSecurityEvent({
      type: scan.threatCategory,
      severity: scan.threatCategory === "malware_detected" ? "critical" : "high",
      ip: "upload-worker",
      method: "POST",
      path: "/api/v1/attempts/upload",
      matchedRule: scan.matchedRule || "document_scan_blocked",
      payloadExcerpt: `${doc.originalFilename}: ${scan.scanNote}`.slice(0, 240),
    });
  }

  // Get candidate snapshot for PII redaction if associated with an application
  let candidateInfo: { fullName?: string; email?: string; phone?: string; city?: string } | undefined;
  let appRow: typeof applications.$inferSelect | undefined;
  if (doc.applicationId) {
    const aRows = await db.select().from(applications).where(eq(applications.id, doc.applicationId)).limit(1);
    appRow = aRows[0];
    if (appRow && !appRow.deletedAt) {
      candidateInfo = appRow.contactSnapshot;
    }
  }

  const redacted = scan.extractedText
    ? redactPiiForAi(scan.extractedText, candidateInfo)
    : { redactedText: "", sourceTextHash: "" };

  // Phase 3: Short fenced commit transaction verifying lease token & application.deleted_at FOR UPDATE (A16)
  await withTransaction(async (tx) => {
    if (!(await fenceCompleteInTx(tx, job))) return;

    if (doc.applicationId) {
      const lockedApps = await txQuery<{ deleted_at: string | null; ai_opt_out: boolean; intake_type: string }>(
        tx,
        sql`SELECT deleted_at, ai_opt_out, intake_type FROM applications WHERE id = ${doc.applicationId} FOR UPDATE`
      );
      const locked = lockedApps[0];
      if (!locked || locked.deleted_at !== null) {
        // Application deleted during scan — abort write cleanly
        await tx
          .update(outbox)
          .set({ status: "cancelled", leaseToken: null, leaseUntil: null })
          .where(eq(outbox.id, job.id));
        return;
      }

      await tx
        .update(documents)
        .set({
          storageKey: cleanStorageKey,
          sizeBytes: cleanSizeBytes,
          cdrApplied: scan.cdrApplied,
          avEngine: scan.avEngine,
          pageCount: scan.pageCount,
          scanStatus: scan.scanStatus,
          scanNote: scan.scanNote,
          extractedText: scan.scanStatus === "clean" ? scan.extractedText : null,
          redactedText: scan.scanStatus === "clean" ? redacted.redactedText : null,
          extractionQuality: scan.extractionQuality,
          parsedProfile: scan.scanStatus === "clean" ? scan.parsedProfile : null,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, doc.id));

      if (scan.scanStatus === "infected" || scan.scanStatus === "failed") {
        // Restrict document and flag application for recruiter replacement (PRD 5.3 & A05)
        const existingApp = await tx.select().from(applications).where(eq(applications.id, doc.applicationId)).limit(1);
        const curFlags = existingApp[0]?.flags ?? [];
        const nextFlags = Array.from(new Set([...curFlags, "cv_scan_restricted"]));
        await tx
          .update(applications)
          .set({
            flags: nextFlags,
            effectiveTier: "needs_review",
            updatedAt: new Date(),
          })
          .where(eq(applications.id, doc.applicationId));

        if (scan.scanStatus === "infected") {
          await tx.insert(fraudFlags).values({
            id: newId("frd"),
            applicationId: doc.applicationId,
            flagType: "malicious_upload_pattern",
            severity: "critical",
            reason: scan.scanNote,
            evidenceJson: {
              documentId: doc.id,
              filename: doc.originalFilename,
              avEngine: scan.avEngine,
              matchedRule: scan.matchedRule || "malware",
            },
            status: "open",
          });
        }
      } else if (scan.scanStatus === "clean" && locked.intake_type === "application") {
        if (locked.ai_opt_out) {
          // Enforce ai_opt_out: route directly to manual_only, never invoke AI (EGM #5)
          await tx
            .update(applications)
            .set({ effectiveTier: "manual_only", updatedAt: new Date() })
            .where(eq(applications.id, doc.applicationId));
        } else {
          // Queue independent AI evaluation job
          await tx
            .insert(outbox)
            .values({
              id: newId("obx"),
              operationKey: `eval:${doc.applicationId}:${doc.id}:v1`,
              topic: "evaluate_application",
              payload: { applicationId: doc.applicationId, documentId: doc.id },
              status: "pending",
              dueAt: new Date(),
            })
            .onConflictDoNothing();
        }
      }
    } else {
      await tx
        .update(documents)
        .set({
          scanStatus: scan.scanStatus,
          scanNote: scan.scanNote,
          extractedText: scan.scanStatus === "clean" ? scan.extractedText : null,
          redactedText: scan.scanStatus === "clean" ? redacted.redactedText : null,
          extractionQuality: scan.extractionQuality,
          parsedProfile: scan.scanStatus === "clean" ? scan.parsedProfile : null,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, doc.id));
    }
  });
}

async function handleEvaluateApplication(job: ClaimedJob): Promise<void> {
  if (process.env.SIMULATE_AI_OUTAGE === "true") {
    throw new Error("Simulated AI provider outage");
  }

  const applicationId = String(job.payload.applicationId || "");
  const simulateUnsupportedQuote = Boolean(job.payload.simulateUnsupportedQuote);
  const db = await getDb();

  const appRows = await db.select().from(applications).where(eq(applications.id, applicationId)).limit(1);
  const app = appRows[0];
  if (!app || app.deletedAt) {
    await markJobComplete(job);
    return;
  }

  // Enforce ai_opt_out strictly (EGM #5)
  if (app.aiOptOut) {
    await withTransaction(async (tx) => {
      if (!(await fenceCompleteInTx(tx, job))) return;
      const locked = await txQuery<{ deleted_at: string | null }>(
        tx,
        sql`SELECT deleted_at FROM applications WHERE id = ${app.id} FOR UPDATE`
      );
      if (!locked[0] || locked[0].deleted_at !== null) return;
      await tx
        .update(applications)
        .set({ effectiveTier: "manual_only", updatedAt: new Date() })
        .where(eq(applications.id, app.id));
    });
    return;
  }

  // Check clean CV document
  const docRows = await db
    .select()
    .from(documents)
    .where(and(eq(documents.applicationId, app.id), isNull(documents.deletedAt)))
    .limit(1);
  const doc = docRows[0];
  if (!doc || doc.scanStatus !== "clean") {
    // Never parse or score quarantined/infected files (A05)
    await markJobComplete(job);
    return;
  }

  // Check approved rubric (PRD 7.2)
  if (!app.requisitionId) {
    await markJobComplete(job);
    return;
  }
  const reqRows = await db.select().from(requisitions).where(eq(requisitions.id, app.requisitionId)).limit(1);
  const req = reqRows[0];
  if (!req) {
    await markJobComplete(job);
    return;
  }
  if (!req.activeRubricVersionId) {
    // Blocked until hiring team approves a rubric
    await withTransaction(async (tx) => {
      // Serialize with first approval so either the approval finds a blocked record,
      // or this worker sees the approval and retries its own leased job.
      const [current] = await tx.select({ rubric: requisitions.activeRubricVersionId })
        .from(requisitions).where(eq(requisitions.id, req.id)).for("update");
      if (current?.rubric) {
        await tx.update(outbox).set({ status: "pending", leaseToken: null, leaseUntil: null, dueAt: new Date(), attempts: 0 })
          .where(and(eq(outbox.id, job.id), eq(outbox.leaseToken, job.leaseToken)));
        return;
      }
      if (!(await fenceCompleteInTx(tx, job))) return;
      const locked = await txQuery<{ deleted_at: string | null }>(
        tx,
        sql`SELECT deleted_at FROM applications WHERE id = ${app.id} FOR UPDATE`
      );
      if (!locked[0] || locked[0].deleted_at !== null) return;
      const evalId = newId("eval");
      await tx.insert(evaluations).values({
        id: evalId,
        applicationId: app.id,
        documentId: doc.id,
        rubricVersionId: null,
        status: "blocked",
        tier: "needs_review",
        summary: "Evaluation blocked: no approved rubric version exists for this requisition yet.",
        modelName: "qfl-evidence-evaluator-v1",
        promptVersion: "2026-12-15.1",
      });
    });
    return;
  }

  // Check monthly AI budget ceiling (PRD 13.2)
  const budgetRows = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, "ai_monthly_budget_cents"))
    .limit(1);
  const rawBudget = budgetRows[0]?.value;
  const parsedBudget =
    typeof rawBudget === "number"
      ? rawBudget
      : typeof rawBudget === "object" && rawBudget !== null && "cents" in rawBudget
      ? Number((rawBudget as { cents?: unknown }).cents)
      : Number(rawBudget ?? 50_000);
  const budgetCents = Number.isFinite(parsedBudget) ? parsedBudget : 50_000;
  const spendRows = await rawQuery<{ total: string | null }>(
    `SELECT COALESCE(SUM(cost_usd_cents), 0)::text AS total FROM evaluations WHERE created_at >= date_trunc('month', NOW())`
  );
  const currentSpend = Number(spendRows[0]?.total ?? 0);
  if (currentSpend >= budgetCents) {
    await withTransaction(async (tx) => {
      if (!(await fenceCompleteInTx(tx, job))) return;
      const locked = await txQuery<{ deleted_at: string | null }>(
        tx,
        sql`SELECT deleted_at FROM applications WHERE id = ${app.id} FOR UPDATE`
      );
      if (!locked[0] || locked[0].deleted_at !== null) return;
      await tx
        .update(applications)
        .set({ effectiveTier: "manual_only", updatedAt: new Date() })
        .where(eq(applications.id, app.id));
    });
    return;
  }

  const rubRows = await db
    .select()
    .from(rubricVersions)
    .where(eq(rubricVersions.id, req.activeRubricVersionId))
    .limit(1);
  const rubric = rubRows[0];
  if (!rubric || rubric.status !== "approved") {
    await markJobComplete(job);
    return;
  }

  const ansRows = await db
    .select({
      answer: answers,
      question: questions,
    })
    .from(answers)
    .leftJoin(questions, eq(answers.questionId, questions.id))
    .where(eq(answers.applicationId, app.id));

  const redactedCv = doc.redactedText || redactPiiForAi(doc.extractedText || "", app.contactSnapshot).redactedText;
  const redactedNote = redactPiiForAi(app.shortNote, app.contactSnapshot).redactedText;
  const redactedAnswers = ansRows.map(({ answer, question }) => ({
    questionId: answer.questionId,
    prompt: answer.questionPromptSnapshot,
    answerText: redactPiiForAi(
      Array.isArray(answer.answerValue) ? answer.answerValue.join(", ") : String(answer.answerValue),
      app.contactSnapshot
    ).redactedText,
    criterionKey: question?.criterionKey ?? null,
  }));

  const fullHash = redactPiiForAi(
    [redactedCv, redactedNote, ...redactedAnswers.map((a) => a.answerText)].join("\n\n")
  ).sourceTextHash;

  // Phase 2: Execute AI evaluation outside DB transaction
  const evalOut = await runAiEvaluation({
    redactedCvText: redactedCv,
    extractionQuality: (doc.extractionQuality as "high" | "low" | "unreadable") || "unreadable",
    shortNote: redactedNote,
    answers: redactedAnswers,
    mustHaves: rubric.mustHaves,
    criteria: rubric.criteria,
    strongFitThreshold: rubric.strongFitThreshold,
    potentialFitThreshold: rubric.potentialFitThreshold,
    estimatedYearsExperience: doc.parsedProfile?.estimatedYearsExperience ?? null,
    simulateUnsupportedQuote,
  });

  // Phase 3: Fenced commit tx — verify lease token first, re-check deleted_at FOR UPDATE & never overwrite human override
  await withTransaction(async (tx) => {
    if (!(await fenceCompleteInTx(tx, job))) return;

    const locked = await txQuery<{
      deleted_at: string | null;
      override_score: number | null;
      override_tier: string | null;
      flags: string[];
    }>(
      tx,
      sql`SELECT deleted_at, override_score, override_tier, flags FROM applications WHERE id = ${app.id} FOR UPDATE`
    );
    const cur = locked[0];
    if (!cur || cur.deleted_at !== null) {
      await tx
        .update(outbox)
        .set({ status: "cancelled", leaseToken: null, leaseUntil: null })
        .where(eq(outbox.id, job.id));
      return;
    }

    const evalId = newId("eval");
    await tx.insert(evaluations).values({
      id: evalId,
      applicationId: app.id,
      documentId: doc.id,
      rubricVersionId: rubric.id,
      status: evalOut.status,
      sourceTextHash: fullHash,
      redactionVersion: "v1",
      mustHaveResults: evalOut.mustHaveResults,
      criterionRatings: evalOut.criterionRatings,
      answerFeedback: evalOut.answerFeedback,
      computedScore: evalOut.computedScore,
      tier: evalOut.tier,
      missingEvidence: evalOut.missingEvidence,
      summary: evalOut.summary,
      reviewerQuestions: evalOut.reviewerQuestions,
      promptInjectionFlag: evalOut.promptInjectionFlag,
      promptInjectionNote: evalOut.promptInjectionNote,
      modelName: evalOut.modelName,
      promptVersion: evalOut.promptVersion,
      tokensUsed: evalOut.tokensUsed,
      costUsdCents: evalOut.costUsdCents,
    });

    const flags = new Set<string>(cur.flags || []);
    if (evalOut.promptInjectionFlag) flags.add("prompt_injection_flagged");
    if (evalOut.status === "needs_review") flags.add("needs_manual_review");

    // Preserve any existing human override as the effective score/tier!
    const hasHumanOverride = cur.override_score !== null;
    if (hasHumanOverride) flags.add("override_differs_from_rerun");

    await tx
      .update(applications)
      .set({
        currentEvaluationId: evalId,
        effectiveScore: hasHumanOverride ? cur.override_score : evalOut.computedScore,
        effectiveTier: hasHumanOverride ? cur.override_tier : evalOut.tier,
        flags: Array.from(flags),
        updatedAt: new Date(),
      })
      .where(eq(applications.id, app.id));
  });
}

async function handleVerifyClaims(job: ClaimedJob): Promise<void> {
  const applicationId = String(job.payload.applicationId || "");
  const db = await getDb();
  const appRows = await db.select().from(applications).where(eq(applications.id, applicationId)).limit(1);
  const app = appRows[0];
  if (!app || app.deletedAt) {
    await markJobComplete(job);
    return;
  }

  const links = app.links || {};
  const entries = Object.entries(links).filter(([, v]) => typeof v === "string" && v.trim().length > 0) as [string, string][];

  const findingsToInsert: Array<{
    claimType: string;
    claimText: string;
    status: "verified" | "partially_verified" | "unverified" | "contradicted";
    sourceUrl: string | null;
    confidence: "high" | "medium" | "low";
    evidence: string;
    rationale: string;
  }> = [];

  if (entries.length === 0) {
    // Missing professional link carries NO penalty (PRD 9.1 & A12)
    findingsToInsert.push({
      claimType: "professional_link",
      claimText: "Candidate-supplied professional profile links",
      status: "unverified",
      sourceUrl: null,
      confidence: "low",
      evidence: "No external professional links supplied by candidate.",
      rationale: "Neutral finding: missing links carry no score penalty.",
    });
  } else {
    for (const [kind, url] of entries) {
      const validPublicHttps = isSafePublicHttpsUrl(url, { allowHttp: false });

      if (!validPublicHttps) {
        findingsToInsert.push({
          claimType: "professional_link",
          claimText: `${kind}: ${url}`,
          status: "unverified",
          sourceUrl: null,
          confidence: "low",
          evidence: "URL is non-HTTPS or outside permitted public web destinations.",
          rationale: "Blocked from outbound retrieval for SSRF safety; neutral finding.",
        });
        continue;
      }

      const permittedDomains = ["github.com", "linkedin.com", "gitlab.com", "orcid.org"];
      const parsed = new URL(url);
      const isRecognisedHost = permittedDomains.some(
        (d) => parsed.hostname === d || parsed.hostname.endsWith(`.${d}`)
      );

      findingsToInsert.push({
        claimType: kind === "github" || kind === "portfolio" ? "portfolio" : "professional_link",
        claimText: `${kind} profile (${parsed.hostname})`,
        status: isRecognisedHost ? "partially_verified" : "unverified",
        sourceUrl: url,
        confidence: isRecognisedHost ? "medium" : "low",
        evidence: isRecognisedHost
          ? `Well-formed public ${parsed.hostname} profile link recorded for reviewer inspection.`
          : `Public HTTPS link recorded (${parsed.hostname}); requires manual reviewer inspection.`,
        rationale:
          "External link kept separate from submitted CV evidence; human reviewer confirms identity match before any reassessment.",
      });
    }
  }

  await withTransaction(async (tx) => {
    if (!(await fenceCompleteInTx(tx, job))) return;

    const locked = await txQuery<{ deleted_at: string | null }>(
      tx,
      sql`SELECT deleted_at FROM applications WHERE id = ${app.id} FOR UPDATE`
    );
    if (!locked[0] || locked[0].deleted_at !== null) {
      await tx
        .update(outbox)
        .set({ status: "cancelled", leaseToken: null, leaseUntil: null })
        .where(eq(outbox.id, job.id));
      return;
    }

    for (const f of findingsToInsert) {
      await tx.insert(verificationFindings).values({
        id: newId("ver"),
        applicationId: app.id,
        ...f,
      });
    }
  });
}

async function handleSendEmail(job: ClaimedJob) {
  const messageId = String(job.payload.emailMessageId || "");
  const result = await dispatchEmailMessage(messageId);
  if (result.status === "failed") throw new Error(result.error || "Email dispatch failed");
  await markJobComplete(job);
  return result.status;
}

// Claim just the new invitation. The scheduled worker uses the same lease and retry policy.
export async function sendQueuedInvitation(jobId: string) {
  const [job] = await claimDueOutboxJobs(1, jobId);
  if (!job) return "queued";
  try {
    return await handleSendEmail(job);
  } catch (error) {
    await markJobFailed(job, error instanceof Error ? error.message : "Invitation dispatch failed");
    return "retrying";
  }
}

async function handlePurgeStorageObject(job: ClaimedJob): Promise<void> {
  const storageKey = String(job.payload.storageKey || "");
  if (storageKey) {
    await deletePrivateObject(storageKey);
  }
  await markJobComplete(job);
}

async function handleCleanupAbandoned(job: ClaimedJob): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const db = await getDb();
  const expiredDocs = await db
    .select()
    .from(documents)
    .where(and(isNull(documents.applicationId), lte(documents.expiresAt, cutoff), isNull(documents.deletedAt)))
    .limit(50);

  for (const doc of expiredDocs) {
    await deletePrivateObject(doc.storageKey);
    await db
      .update(documents)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(documents.id, doc.id), isNull(documents.applicationId)));
  }

  await db
    .update(submissionAttempts)
    .set({ status: "abandoned" })
    .where(and(eq(submissionAttempts.status, "open"), lte(submissionAttempts.expiresAt, cutoff)));

  await markJobComplete(job);
}

export async function processOutboxBatch(limit = 20): Promise<{
  processed: number;
  completed: number;
  failed: number;
}> {
  const jobs = await claimDueOutboxJobs(limit);
  let completed = 0;
  let failed = 0;

  for (const job of jobs) {
    try {
      if (job.topic === "scan_document") {
        await handleScanDocument(job);
      } else if (job.topic === "evaluate_application") {
        await handleEvaluateApplication(job);
      } else if (job.topic === "verify_claims") {
        await handleVerifyClaims(job);
      } else if (job.topic === "send_email") {
        await handleSendEmail(job);
      } else if (job.topic === "purge_storage_object") {
        await handlePurgeStorageObject(job);
      } else if (job.topic === "cleanup_abandoned") {
        await handleCleanupAbandoned(job);
      } else if (job.topic === "aegis_verify_remediation") {
        const incidentId = String(job.payload.incidentId || "");
        if (incidentId) {
          const mod = await import("./aegis-responder-service");
          await mod.verifyIncidentRemediation(incidentId);
        }
        await markJobComplete(job);
      } else {
        await markJobComplete(job);
      }
      completed++;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown worker error";
      await markJobFailed(job, message);
      failed++;
    }
  }

  return { processed: jobs.length, completed, failed };
}

export async function replayOutboxJob(
  outboxId: string,
  actorId: string,
  actorRole: string
): Promise<void> {
  await withTransaction(async (tx) => {
    await tx
      .update(outbox)
      .set({
        status: "pending",
        attempts: 0,
        dueAt: new Date(),
        leaseToken: null,
        leaseUntil: null,
        lastError: null,
      })
      .where(and(eq(outbox.id, outboxId), or(eq(outbox.status, "failed"), eq(outbox.status, "dead_letter"))));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId,
      actorRole,
      action: "outbox:replay",
      entityType: "outbox",
      entityId: outboxId,
      metadata: {},
    });
  });
}

async function drainAfterCommit() {
  // Scanning a CV can enqueue a second job for scoring.
  for (let pass = 0; pass < 4; pass++) {
    const res = await processOutboxBatch(20);
    if (res.processed === 0) break;
  }
}

let localDrainInFlight = false;

export function scheduleLocalWorkerDrain(): void {
  if (!isAutoRunWorkerEnabled()) return;
  if (process.env.VERCEL === "1") {
    // Bind the work to the request lifetime. A bare timer may be frozen at response time.
    after(drainAfterCommit);
    return;
  }
  if (localDrainInFlight) return;
  localDrainInFlight = true;
  setTimeout(() => {
    void drainAfterCommit().catch(() => {
      // The scheduled worker retries durable jobs.
    }).finally(() => { localDrainInFlight = false; });
  }, 25);
}
