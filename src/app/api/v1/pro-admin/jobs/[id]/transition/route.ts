import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, withTransaction } from "@/db/client";
import { auditLog, postings, requisitions } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { requireStepUp } from "@/services/stepup-service";
import { approveRequisitionGates, DomainError, transitionPostingState } from "@/services/jobs-service";
import { parseWatToUtc } from "@/lib/env";
import { newId } from "@/lib/crypto";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";

export const runtime = "nodejs";

const transitionSchema = z.object({
  action: z.enum([
    "approve_gates",
    "publish",
    "schedule",
    "window",
    "pause",
    "resume",
    "close",
    "reopen",
    "withdraw",
    "apply_revision",
    "adjust_headcount",
    "toggle_score_sorting",
  ]),
  gates: z.array(z.enum(["content", "funding", "pay"])).optional(),
  budgetApprovalRef: z.string().max(120).optional(),
  opensAtWat: z.string().nullable().optional(),
  closesAtWat: z.string().nullable().optional(),
  expectedVersion: z.number().int().optional(),
  revisionId: z.string().optional(),
  reason: z.string().max(500).optional(),
  headcountTarget: z.number().int().min(1).max(500).optional(),
  scoreSortingEnabled: z.boolean().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    // Authenticate BEFORE any DB lookup to eliminate unauthenticated posting-ID existence oracle
    await requireStaffRequest(req, {}, "posting:transition:auth");
    const { id: postingId } = await context.params;
    const parsed = await parseStrictJson(req, transitionSchema, {
      skipInjectionScanFields: ["reason"],
    });

    const db = await getDb();
    const pRows = await db.select().from(postings).where(eq(postings.id, postingId)).limit(1);
    const posting = pRows[0];
    if (!posting) throw new DomainError(404, "POSTING_NOT_FOUND", "Posting not found.");

    if (parsed.action === "approve_gates") {
      const { session } = await requireStaffRequest(
        req,
        { roles: ["admin", "recruiter"], requisitionId: posting.requisitionId },
        "requisition:approve_gates"
      );
      if (!posting.requisitionId) {
        throw new DomainError(422, "NO_REQUISITION", "Interest campaigns do not require funding approval gates.");
      }
      const updated = await approveRequisitionGates({
        requisitionId: posting.requisitionId,
        gates: parsed.gates || ["content", "funding", "pay"],
        budgetApprovalRef: parsed.budgetApprovalRef,
        actor: session,
      });
      return jsonOk({ requisition: updated });
    }

    if (parsed.action === "adjust_headcount") {
      const { session } = await requireStaffRequest(
        req,
        { roles: ["admin", "recruiter"], requirePublish: true, requisitionId: posting.requisitionId },
        "requisition:adjust_headcount"
      );
      if (!posting.requisitionId || !parsed.headcountTarget) {
        throw new DomainError(422, "INVALID_HEADCOUNT", "Valid requisition and headcountTarget required.");
      }
      await withTransaction(async (tx) => {
        const rRows = await tx.select().from(requisitions).where(eq(requisitions.id, posting.requisitionId!)).limit(1);
        const r = rRows[0];
        if (!r) throw new DomainError(404, "REQUISITION_NOT_FOUND", "Requisition not found.");
        if (parsed.headcountTarget! < r.headcountFilled) {
          throw new DomainError(422, "BELOW_FILLED", "Target headcount cannot be below already filled count.");
        }
        await tx
          .update(requisitions)
          .set({
            headcountTarget: parsed.headcountTarget!,
            status: parsed.headcountTarget! > r.headcountFilled ? "open" : "filled",
            version: r.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(requisitions.id, r.id));
        await tx.insert(auditLog).values({
          id: newId("aud"),
          actorId: session.userId,
          actorRole: session.role,
          action: "requisition:adjust_headcount",
          entityType: "requisition",
          entityId: r.id,
          metadata: { from: r.headcountTarget, to: parsed.headcountTarget, reason: parsed.reason || null },
        });
      });
      return jsonOk({ ok: true });
    }

    if (parsed.action === "toggle_score_sorting") {
      const { session } = await requireStaffRequest(
        req,
        { roles: ["admin", "recruiter", "hiring_manager"], requisitionId: posting.requisitionId },
        "requisition:toggle_score_sorting"
      );
      if (!posting.requisitionId) throw new DomainError(422, "NO_REQUISITION", "Requisition required.");
      await db
        .update(requisitions)
        .set({ scoreSortingEnabled: Boolean(parsed.scoreSortingEnabled), updatedAt: new Date() })
        .where(eq(requisitions.id, posting.requisitionId));
      return jsonOk({ ok: true, scoreSortingEnabled: Boolean(parsed.scoreSortingEnabled) });
    }

    const { session } = await requireStaffRequest(
      req,
      { requirePublish: true, requisitionId: posting.requisitionId },
      `posting:${parsed.action}`
    );

    if (["withdraw", "close"].includes(parsed.action)) {
      await requireStepUp(session, "posting:" + parsed.action);
    }
    const opensAt = parsed.opensAtWat ? parseWatToUtc(parsed.opensAtWat) : parsed.opensAtWat === null ? null : undefined;
    const closesAt = parsed.closesAtWat ? parseWatToUtc(parsed.closesAtWat) : parsed.closesAtWat === null ? null : undefined;

    const updated = await transitionPostingState({
      postingId,
      action: parsed.action,
      expectedVersion: parsed.expectedVersion,
      revisionId: parsed.revisionId,
      opensAt,
      closesAt,
      reason: parsed.reason,
      actor: session,
    });
    return jsonOk({ posting: updated });
  } catch (err) {
    return handleApiError(err, req);
  }
}

