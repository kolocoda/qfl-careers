import { NextRequest } from "next/server";
import { desc, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, withTransaction } from "@/db/client";
import {
  applications,
  auditLog,
  emailMessages,
  evaluations,
  outbox,
  overrides,
  postings,
  privacyRequests,
  requisitionAssignments,
  requisitions,
  systemSettings,
  users,
} from "@/db/schema";
import {
  getScopedRequisitionIds,
  requireStaffRequest,
  verifyPermission,
} from "@/lib/auth";
import { maskSecretTokensInText, newId, normaliseEmail } from "@/lib/crypto";
import { processOutboxBatch, replayOutboxJob } from "@/services/worker-service";
import { executeAuthorisedPrivacyDeletion } from "@/services/privacy-service";
import { DomainError } from "@/services/jobs-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson, parseStrictQuery } from "@/lib/security/input-guard";
import { clearSetup, createStaffAccount, endAccess, queueStaffNotice, removeAllPasskeys, temporaryAccess } from "@/services/staff-access";
import { scheduleLocalWorkerDrain } from "@/services/worker-service";
import { requireStepUp } from "@/services/stepup-service";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const opsGetQuerySchema = z
  .object({
    section: z.enum(["overview", "communications", "pipeline", "settings"]).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "ops:view");
    const parsedQuery = parseStrictQuery(req, opsGetQuerySchema);
    const section = parsedQuery.section || "overview";
    const db = await getDb();

    if (section === "communications") {
      await verifyPermission(session, { roles: ["admin", "recruiter"] }, "ops:communications");
      const scopedReqIds = await getScopedRequisitionIds(session);
      const rawMessages = await db
        .select({
          id: emailMessages.id,
          deliveryKey: emailMessages.deliveryKey,
          applicationId: emailMessages.applicationId,
          recipientEmail: emailMessages.recipientEmail,
          recipientName: emailMessages.recipientName,
          templateName: emailMessages.templateName,
          templateVersion: emailMessages.templateVersion,
          subject: emailMessages.subject,
          textBody: emailMessages.textBody,
          status: emailMessages.status,
          sentAt: emailMessages.sentAt,
          errorMessage: emailMessages.errorMessage,
          createdAt: emailMessages.createdAt,
        })
        .from(emailMessages)
        .orderBy(desc(emailMessages.createdAt))
        .limit(250);

      let messages = rawMessages;
      if (scopedReqIds !== null) {
        const scopedApps = await db
          .select({ id: applications.id, requisitionId: applications.requisitionId })
          .from(applications)
          .where(isNull(applications.deletedAt));
        const allowedAppIds = new Set(
          scopedApps
            .filter((a) => Boolean(a.requisitionId && scopedReqIds.includes(a.requisitionId)))
            .map((a) => a.id)
        );
        messages = rawMessages.filter((m) => Boolean(m.applicationId && allowedAppIds.has(m.applicationId)));
      }

      return jsonOk({
        messages: messages.slice(0, 100).map((m) => ({
          ...m,
          textBody: maskSecretTokensInText(m.textBody, m.templateName),
        })),
      });
    }

    if (section === "pipeline") {
      await verifyPermission(session, { roles: ["admin", "recruiter"] }, "ops:pipeline");
      const isOrgAdmin = session.role === "admin";
      // Explicit allowlisted DTOs — never expose leaseToken or raw payload internals.
      // Non-admin recruiters only see their own audit actions (never org-wide admin activity).
      const jobs = await db
        .select({
          id: outbox.id,
          operationKey: outbox.operationKey,
          topic: outbox.topic,
          status: outbox.status,
          attempts: outbox.attempts,
          maxAttempts: outbox.maxAttempts,
          lastError: outbox.lastError,
          createdAt: outbox.createdAt,
          completedAt: outbox.completedAt,
        })
        .from(outbox)
        .orderBy(desc(outbox.createdAt))
        .limit(100);
      const audits = await db
        .select({
          id: auditLog.id,
          actorId: auditLog.actorId,
          actorRole: auditLog.actorRole,
          action: auditLog.action,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          metadata: auditLog.metadata,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(isOrgAdmin ? undefined : eq(auditLog.actorId, session.userId))
        .orderBy(desc(auditLog.createdAt))
        .limit(80);
      return jsonOk({ jobs, audits });
    }

    if (section === "settings") {
      await verifyPermission(session, { roles: ["admin"] }, "ops:settings");
      const staff = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          canPublish: users.canPublish,
          canDecide: users.canDecide,
          canExport: users.canExport,
          canViewCv: users.canViewCv,
          canApproveRubric: users.canApproveRubric,
          allRequisitionsAccess: users.allRequisitionsAccess,
          canViewAegis: users.canViewAegis,
          canManageAegis: users.canManageAegis,
          mfaRequired: users.mfaRequired,
          isActive: users.isActive,
          lastLoginAt: users.lastLoginAt,
        })
        .from(users)
        .where(ne(users.role, "system"));
      const assignments = await db.select().from(requisitionAssignments);
      const settings = await db.select().from(systemSettings);
      const privReqs = await db
        .select({
          id: privacyRequests.id,
          type: privacyRequests.type,
          requesterEmail: privacyRequests.requesterEmail,
          requesterName: privacyRequests.requesterName,
          applicationRef: privacyRequests.applicationRef,
          status: privacyRequests.status,
          verifiedAt: privacyRequests.verifiedAt,
          completedAt: privacyRequests.completedAt,
          createdAt: privacyRequests.createdAt,
        })
        .from(privacyRequests)
        .orderBy(desc(privacyRequests.createdAt));
      const reqList = await db
        .select({ id: requisitions.id, reference: requisitions.reference, title: requisitions.title })
        .from(requisitions);
      return jsonOk({ staff, assignments, settings, privacyRequests: privReqs, requisitions: reqList });
    }

    // Reports & Overview — strictly scoped to assigned requisitions (A10)
    const scopedReqIds = await getScopedRequisitionIds(session);
    const [allReqs, allPostings, allApps, allEvals, allOverrides, allMails, allJobs] = await Promise.all([
      db.select().from(requisitions),
      db.select().from(postings),
      db.select().from(applications).where(isNull(applications.deletedAt)),
      db.select().from(evaluations),
      db.select().from(overrides),
      db.select().from(emailMessages),
      db.select().from(outbox),
    ]);

    const visibleReqs = scopedReqIds === null ? allReqs : allReqs.filter((r) => scopedReqIds.includes(r.id));
    const visiblePostings =
      scopedReqIds === null
        ? allPostings
        : allPostings.filter((p) => Boolean(p.requisitionId && scopedReqIds.includes(p.requisitionId)));
    const visibleApps =
      scopedReqIds === null
        ? allApps
        : allApps.filter((a) => Boolean(a.requisitionId && scopedReqIds.includes(a.requisitionId)));
    const visibleAppIds = new Set(visibleApps.map((a) => a.id));
    const visibleEvals =
      scopedReqIds === null ? allEvals : allEvals.filter((e) => visibleAppIds.has(e.applicationId));
    const visibleOverrides =
      scopedReqIds === null ? allOverrides : allOverrides.filter((o) => visibleAppIds.has(o.applicationId));
    const visibleMails =
      scopedReqIds === null
        ? allMails
        : allMails.filter((m) => Boolean(m.applicationId && visibleAppIds.has(m.applicationId)));

    const jobApps = visibleApps.filter((a) => a.intakeType === "application");
    const interests = visibleApps.filter((a) => a.intakeType === "interest");

    const stageCounts: Record<string, number> = {};
    for (const a of jobApps) {
      stageCounts[a.stage] = (stageCounts[a.stage] || 0) + 1;
    }

    const tierCounts: Record<string, number> = {};
    for (const a of jobApps) {
      const t = a.effectiveTier || "unscored";
      tierCounts[t] = (tierCounts[t] || 0) + 1;
    }

    const totalAiCostCents = visibleEvals.reduce((s, e) => s + (e.costUsdCents || 0), 0);
    const totalTokens = visibleEvals.reduce((s, e) => s + (e.tokensUsed || 0), 0);
    const reviewedScored = jobApps.filter((a) => a.firstReviewedAt && a.currentEvaluationId).length;
    const overrideCount = new Set(visibleOverrides.map((o) => o.applicationId)).size;

    const canSeeOpsQueue = session.role === "admin" || session.role === "recruiter";

    return jsonOk({
      overview: {
        openRequisitions: visibleReqs.filter((r) => r.status === "open").length,
        openPostings: visiblePostings.filter((p) => p.state === "open" && p.intakeType === "application").length,
        openInterestCampaigns: visiblePostings.filter((p) => p.state === "open" && p.intakeType === "interest").length,
        awaitingFirstReview: jobApps.filter((a) => a.stage === "new" && !a.firstReviewedAt).length,
        totalApplications: jobApps.length,
        totalInterests: interests.length,
        failedDeliveries: visibleMails.filter((m) => m.status === "failed" || m.status === "bounced").length,
        blockedEvaluations: visibleEvals.filter((e) => e.status === "blocked" || e.status === "needs_review").length,
        pendingJobs: canSeeOpsQueue ? allJobs.filter((j) => j.status === "pending" || j.status === "failed").length : 0,
        deadLetterJobs: canSeeOpsQueue ? allJobs.filter((j) => j.status === "dead_letter").length : 0,
      },
      reports: {
        stageCounts,
        tierCounts,
        requisitionHeadcount: visibleReqs.map((r) => ({
          id: r.id,
          reference: r.reference,
          title: r.title,
          department: r.department,
          productLine: r.productLine,
          headcountTarget: r.headcountTarget,
          headcountFilled: r.headcountFilled,
          applicationCount: jobApps.filter((a) => a.requisitionId === r.id).length,
          status: r.status,
        })),
        interestSeparateMetrics: {
          totalRegistrations: interests.length,
          convertedToApplication: jobApps.filter((a) => Boolean(a.originatingInterestId)).length,
        },
        aiMetrics: {
          evaluationRuns: visibleEvals.length,
          totalTokens,
          totalCostUsd: Number((totalAiCostCents / 100).toFixed(2)),
          overrideRatePercent: reviewedScored > 0 ? Math.round((overrideCount / reviewedScored) * 100) : 0,
        },
        emailMetrics: {
          total: visibleMails.length,
          sentOrDelivered: visibleMails.filter((m) => m.status === "sent" || m.status === "delivered").length,
          bouncedOrFailed: visibleMails.filter((m) => m.status === "bounced" || m.status === "failed").length,
          suppressed: visibleMails.filter((m) => m.status === "suppressed").length,
        },
      },
      viewerRole: session.role,
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const opsPostSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reset_staff"), userId: z.string().min(1).max(80), identityVerified: z.literal(true) }).strict(),
  z.object({ action: z.literal("run_worker") }).strict(),
  z.object({ action: z.literal("replay_job"), outboxId: z.string().min(1).max(80) }).strict(),
  z
    .object({
      action: z.literal("invite_staff"),
      email: z.string().email().max(200),
      name: z.string().min(2).max(120),
      role: z.enum(["admin", "recruiter", "hiring_manager", "reviewer"]),
      canPublish: z.boolean().default(false),
      canDecide: z.boolean().default(false),
      canExport: z.boolean().default(false),
      canViewCv: z.boolean().default(true),
      canApproveRubric: z.boolean().default(false),
      allRequisitionsAccess: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal("toggle_staff_active"),
      userId: z.string().min(1).max(80),
      isActive: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal("assign_requisition"),
      userId: z.string().min(1).max(80),
      requisitionId: z.string().min(1).max(80),
      accessLevel: z.enum(["owner", "recruiter", "hiring_manager", "reviewer"]).default("reviewer"),
      canViewCv: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      action: z.literal("update_setting"),
      key: z.enum([
        "vendor_brief_public_enabled",
        "ai_monthly_budget_cents",
        "ai_allow_pii_to_openai",
        "ai_conversation_retention_days",
        "ai_insights_schedule",
      ]),
      value: z.union([z.boolean(), z.number().int().min(0).max(100_000_000), z.enum(["off", "daily", "weekly"])]),
    })
    .strict(),
  z
    .object({
      action: z.literal("execute_privacy_deletion"),
      privacyRequestId: z.string().min(1).max(80),
      reason: z.string().max(500).optional(),
    })
    .strict(),
]);

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const parsed = await parseStrictJson(req, opsPostSchema, { skipInjectionScanFields: ["password"] });

    if (parsed.action === "run_worker") {
      await requireStaffRequest(req, { roles: ["admin", "recruiter"] }, "ops:run_worker");
      const res = await processOutboxBatch(30);
      return jsonOk(res);
    }

    if (parsed.action === "replay_job") {
      const { session } = await requireStaffRequest(req, { roles: ["admin", "recruiter"] }, "ops:replay_job");
      await replayOutboxJob(parsed.outboxId, session.userId, session.role);
      const res = await processOutboxBatch(10);
      return jsonOk({ replayed: true, worker: res });
    }

    // All user, settings, and privacy deletion actions require Admin
    const { session } = await requireStaffRequest(req, { roles: ["admin"] }, `ops:${parsed.action}`);
    const db = await getDb();

    if (parsed.action === "invite_staff") {
      await requireStepUp(session, "ops:invite_staff", ip);
      const access = temporaryAccess();
      const userId = newId("usr");
      const email = normaliseEmail(parsed.email);
      const invitation = await createStaffAccount({
        id: userId,
        email,
        name: parsed.name.trim(),
        role: parsed.role,
        ...access.fields,
        canPublish: parsed.role === "admin" || parsed.canPublish,
        canDecide: parsed.role === "admin" || parsed.canDecide,
        canExport: parsed.role === "admin" || parsed.canExport,
        canViewCv: parsed.role === "admin" || parsed.canViewCv,
        canApproveRubric: parsed.role === "admin" || parsed.canApproveRubric,
        allRequisitionsAccess: parsed.role === "admin" || parsed.allRequisitionsAccess,
        canViewAegis: parsed.role === "admin",
        canManageAegis: parsed.role === "admin",
        isActive: true,
        invitedBy: session.userId,
      }, access.handoff.temporaryPassword);
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "staff:invite",
        entityType: "user",
        entityId: userId,
        metadata: { role: parsed.role, invitationStatus: invitation.status },
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ userId, email, invitation, ...access.handoff }, 201, { "Cache-Control": "no-store" });
    }

    if (parsed.action === "reset_staff") {
      await requireStepUp(session, "ops:reset_staff", ip);
      if (parsed.userId === session.userId) throw new DomainError(403, "SELF_RESET", "Ask another administrator or use a recovery code.");
      const access = temporaryAccess();
      const target = await withTransaction(async tx => {
        const [staff] = await tx.select().from(users).where(eq(users.id, parsed.userId)).for("update");
        if (!staff?.isActive) throw new DomainError(409, "STAFF_INACTIVE", "Select an active staff account.");
        await tx.update(users).set(access.fields).where(eq(users.id, staff.id));
        await endAccess(tx, staff.id);
        await removeAllPasskeys(tx, staff);
        await queueStaffNotice(tx, staff, "staff_reset", access.handoff.temporaryPassword);
        return staff.email;
      });
      scheduleLocalWorkerDrain();
      await recordChainedAuditLog({
        actorId: session.userId, actorRole: session.role, action: "staff:reset_access",
        entityType: "user", entityId: parsed.userId, metadata: { identityVerified: true }, ipAddress: ip, userAgent: ua,
      });
      return jsonOk({ email: target, ...access.handoff }, 200, { "Cache-Control": "no-store" });
    }

    if (parsed.action === "toggle_staff_active") {
      await requireStepUp(session, "ops:toggle_staff_active", ip);
      if (parsed.userId === session.userId && !parsed.isActive) {
        throw new DomainError(400, "SELF_DISABLE_BLOCKED", "You cannot disable your own active admin account.");
      }
      await withTransaction(async tx => {
        await tx.update(users).set({ ...clearSetup, isActive: parsed.isActive, updatedAt: new Date() })
          .where(eq(users.id, parsed.userId));
        if (!parsed.isActive) await endAccess(tx, parsed.userId);
      });
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: parsed.isActive ? "staff:enable" : "staff:disable_and_revoke",
        entityType: "user",
        entityId: parsed.userId,
        metadata: {},
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ ok: true });
    }

    if (parsed.action === "assign_requisition") {
      await requireStepUp(session, "ops:assign_requisition", ip);
      await db
        .insert(requisitionAssignments)
        .values({
          id: newId("rass"),
          userId: parsed.userId,
          requisitionId: parsed.requisitionId,
          accessLevel: parsed.accessLevel,
          canViewCv: parsed.canViewCv,
        })
        .onConflictDoUpdate({
          target: [requisitionAssignments.userId, requisitionAssignments.requisitionId],
          set: { accessLevel: parsed.accessLevel, canViewCv: parsed.canViewCv },
        });
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "staff:assign_requisition",
        entityType: "requisition",
        entityId: parsed.requisitionId,
        metadata: { userId: parsed.userId, accessLevel: parsed.accessLevel, canViewCv: parsed.canViewCv },
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ ok: true });
    }

    if (parsed.action === "update_setting") {
      if (parsed.key === "ai_allow_pii_to_openai") {
        await requireStepUp(session, "ops:update_security_setting", ip);
      }
      if (
        (parsed.key === "vendor_brief_public_enabled" || parsed.key === "ai_allow_pii_to_openai") &&
        typeof parsed.value !== "boolean"
      ) {
        throw new DomainError(422, "INVALID_SETTING_VALUE", `${parsed.key} must be boolean.`);
      }
      if (
        (parsed.key === "ai_monthly_budget_cents" || parsed.key === "ai_conversation_retention_days") &&
        typeof parsed.value !== "number"
      ) {
        throw new DomainError(422, "INVALID_SETTING_VALUE", `${parsed.key} must be an integer.`);
      }
      if (parsed.key === "ai_conversation_retention_days" &&
          (typeof parsed.value !== "number" || parsed.value < 7 || parsed.value > 730)) {
        throw new DomainError(422, "INVALID_SETTING_VALUE", "Conversation retention must be between 7 and 730 days.");
      }
      if (parsed.key === "ai_insights_schedule" && typeof parsed.value !== "string") {
        throw new DomainError(422, "INVALID_SETTING_VALUE", "ai_insights_schedule must be off, daily, or weekly.");
      }
      await db
        .insert(systemSettings)
        .values({
          key: parsed.key,
          value: parsed.value,
          updatedBy: session.userId,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value: parsed.value, updatedBy: session.userId, updatedAt: new Date() },
        });
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "settings:update",
        entityType: "system_setting",
        entityId: parsed.key,
        metadata: { value: parsed.value },
        ipAddress: ip,
        userAgent: ua,
      });
      return jsonOk({ ok: true });
    }

    if (parsed.action === "execute_privacy_deletion") {
      await requireStepUp(session, "ops:execute_privacy_deletion", ip);
      const res = await executeAuthorisedPrivacyDeletion({
        privacyRequestId: parsed.privacyRequestId,
        reason: parsed.reason,
        actor: session,
      });
      return jsonOk(res);
    }

    return jsonOk({ ok: false }, 400);
  } catch (err) {
    return handleApiError(err, req);
  }
}
