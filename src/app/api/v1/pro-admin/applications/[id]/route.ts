import { NextRequest } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, withTransaction } from "@/db/client";
import { applications, auditLog, outbox } from "@/db/schema";
import { requireStaffRequest, verifyPermission } from "@/lib/auth";
import { requireStepUp } from "@/services/stepup-service";
import {
  addApplicationNote,
  getApplicationDetailForStaff,
  inviteInterestRegistrant,
  liftReapplyDisqualification,
  queueEvaluationRerun,
  queueStaffCandidateEmail,
  recordHumanOverride,
  removeApplicantFromOffer,
  sendReferenceRequest,
  transitionApplicationStage,
  VALID_STAGES,
} from "@/services/application-ops-service";
import { scheduleLocalWorkerDrain } from "@/services/worker-service";
import { newId } from "@/lib/crypto";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { DomainError } from "@/services/jobs-service";
import { parseStrictJson } from "@/lib/security/input-guard";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(req, {}, "application:detail");
    const detail = await getApplicationDetailForStaff(id, session);
    return jsonOk(detail);
  } catch (err) {
    return handleApiError(err);
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("stage"),
    toStage: z.enum(VALID_STAGES),
    reason: z.string().max(1000).optional(),
    recommendation: z.string().max(1000).optional(),
    expectedVersion: z.number().int().optional(),
  }),
  z.object({
    action: z.literal("override"),
    newScore: z.number().min(0).max(100),
    newTier: z.enum(["strong_fit", "potential_fit", "weak_fit", "needs_review"]),
    reason: z.string().min(3).max(1000),
  }),
  z.object({
    action: z.literal("note"),
    body: z.string().min(1).max(3000),
    category: z.enum(["review", "interview", "correction", "general"]).optional(),
  }),
  z.object({
    action: z.literal("assign"),
    reviewerId: z.string().nullable(),
  }),
  z.object({
    action: z.literal("rerun"),
    simulateUnsupportedQuote: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("email"),
    templateName: z.enum(["shortlist_update", "interview_invite", "rejection_notice"]),
    customMessage: z.string().min(5).max(4000),
    confirmSend: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("request_reference"),
    refereeId: z.string().optional(),
    refereeName: z.string().max(120).optional(),
    refereeRelationship: z.string().max(120).optional(),
    refereeEmail: z.string().email().optional(),
    candidatePermissionConfirmed: z.boolean(),
  }),
  z.object({
    action: z.literal("verify_claims"),
  }),
  z.object({
    action: z.literal("invite_interest"),
    targetPostingId: z.string().min(1),
  }).strict(),
  z.object({
    action: z.literal("reveal_contact"),
  }).strict(),
  z.object({
    action: z.literal("remove_from_offer"),
    mode: z.enum(["remove_consideration", "disqualify_posting", "disqualify_global"]),
    reason: z.string().trim().min(3).max(1000),
  }).strict(),
  z.object({
    action: z.literal("lift_disqualification"),
    blockId: z.string().min(1),
    reason: z.string().trim().min(3).max(1000),
  }).strict(),
]);

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: applicationId } = await context.params;
    const { session } = await requireStaffRequest(req, {}, "application:action");
    const parsed = await parseStrictJson(req, actionSchema, {
      skipInjectionScanFields: ["body", "reason", "recommendation", "customMessage"],
    });

    if (parsed.action === "stage") {
      if (["offer", "hired", "rejected", "removed", "disqualified", "withdrawn", "declined"].includes(parsed.toStage)) {
        await requireStepUp(session, "application:decision");
      }
      const res = await transitionApplicationStage({
        applicationId,
        toStage: parsed.toStage,
        reason: parsed.reason,
        recommendation: parsed.recommendation,
        expectedVersion: parsed.expectedVersion,
        actor: session,
      });
      return jsonOk(res);
    }

    if (parsed.action === "override") {
      const res = await recordHumanOverride({
        applicationId,
        newScore: parsed.newScore,
        newTier: parsed.newTier,
        reason: parsed.reason,
        actor: session,
      });
      return jsonOk(res);
    }

    if (parsed.action === "note") {
      const res = await addApplicationNote({
        applicationId,
        body: parsed.body,
        category: parsed.category,
        actor: session,
      });
      return jsonOk(res, 201);
    }

    if (parsed.action === "assign") {
      const db = await getDb();
      const rows = await db
        .select()
        .from(applications)
        .where(and(eq(applications.id, applicationId), isNull(applications.deletedAt)))
        .limit(1);
      if (!rows[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");
      await verifyPermission(session, { requireDecide: true, requisitionId: rows[0].requisitionId }, "application:assign");
      await withTransaction(async (tx) => {
        await tx
          .update(applications)
          .set({ assignedReviewerId: parsed.reviewerId, updatedAt: new Date() })
          .where(eq(applications.id, applicationId));
        await tx.insert(auditLog).values({
          id: newId("aud"),
          actorId: session.userId,
          actorRole: session.role,
          action: "application:assign_reviewer",
          entityType: "application",
          entityId: applicationId,
          metadata: { reviewerId: parsed.reviewerId },
        });
      });
      return jsonOk({ ok: true });
    }

    if (parsed.action === "rerun") {
      const res = await queueEvaluationRerun({
        applicationId,
        simulateUnsupportedQuote: parsed.simulateUnsupportedQuote,
        actor: session,
      });
      return jsonOk(res, 202);
    }

    if (parsed.action === "email") {
      const res = await queueStaffCandidateEmail({
        applicationId,
        templateName: parsed.templateName,
        customMessage: parsed.customMessage,
        confirmSend: parsed.confirmSend,
        actor: session,
      });
      return jsonOk(res, parsed.confirmSend ? 202 : 200);
    }

    if (parsed.action === "request_reference") {
      const res = await sendReferenceRequest({
        applicationId,
        refereeId: parsed.refereeId,
        refereeName: parsed.refereeName,
        refereeRelationship: parsed.refereeRelationship,
        refereeEmail: parsed.refereeEmail,
        candidatePermissionConfirmed: parsed.candidatePermissionConfirmed,
        actor: session,
      });
      return jsonOk(res, 202);
    }

    if (parsed.action === "verify_claims") {
      const db = await getDb();
      const rows = await db
        .select()
        .from(applications)
        .where(and(eq(applications.id, applicationId), isNull(applications.deletedAt)))
        .limit(1);
      if (!rows[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");
      await verifyPermission(session, { requireDecide: true, requisitionId: rows[0].requisitionId }, "application:verify_claims");
      const obxId = newId("obx");
      await db.insert(outbox).values({
        id: obxId,
        operationKey: `verify:${applicationId}:${Date.now()}`,
        topic: "verify_claims",
        payload: { applicationId },
        status: "pending",
        dueAt: new Date(),
      });
      scheduleLocalWorkerDrain();
      return jsonOk({ outboxId: obxId, status: "queued" }, 202);
    }

    if (parsed.action === "invite_interest") {
      const res = await inviteInterestRegistrant({
        interestApplicationId: applicationId,
        targetPostingId: parsed.targetPostingId,
        actor: session,
      });
      return jsonOk(res, 202);
    }

    if (parsed.action === "reveal_contact") {
      const db = await getDb();
      const rows = await db
        .select({ requisitionId: applications.requisitionId })
        .from(applications)
        .where(and(eq(applications.id, applicationId), isNull(applications.deletedAt)))
        .limit(1);
      if (!rows[0]) throw new DomainError(404, "APPLICATION_NOT_FOUND", "Application not found.");
      await verifyPermission(session, { requisitionId: rows[0].requisitionId }, "application:reveal_pii");
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "application:reveal_pii",
        entityType: "application",
        entityId: applicationId,
        metadata: {},
        ipAddress: getClientIp(req),
        userAgent: req.headers.get("user-agent"),
      });
      return jsonOk({ revealed: true });
    }

    if (parsed.action === "remove_from_offer") {
      await requireStepUp(session, "application:remove_from_offer");
      const res = await removeApplicantFromOffer({
        applicationId,
        mode: parsed.mode,
        reason: parsed.reason,
        actor: session,
      });
      return jsonOk(res);
    }

    if (parsed.action === "lift_disqualification") {
      await requireStepUp(session, "application:lift_disqualification");
      const res = await liftReapplyDisqualification({
        applicationId,
        blockId: parsed.blockId,
        reason: parsed.reason,
        actor: session,
      });
      return jsonOk(res);
    }

    return jsonOk({ error: { code: "UNKNOWN_ACTION", message: "Unsupported action." } }, 400);
  } catch (err) {
    return handleApiError(err);
  }
}
