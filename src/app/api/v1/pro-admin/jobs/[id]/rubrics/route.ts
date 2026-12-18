import { scheduleLocalWorkerDrain } from "@/services/worker-service";
import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { postings, roleProfiles, rubricVersions } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { DomainError, saveAndApproveRubric } from "@/services/jobs-service";
import { draftRubricFromProfile } from "@/lib/ai/evaluator";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: postingId } = await context.params;
    const db = await getDb();
    const pRows = await db.select().from(postings).where(eq(postings.id, postingId)).limit(1);
    const posting = pRows[0];
    if (!posting || !posting.requisitionId) {
      throw new DomainError(404, "REQUISITION_NOT_FOUND", "No requisition linked to this posting.");
    }

    await requireStaffRequest(req, { requisitionId: posting.requisitionId }, "rubrics:list");

    const rows = await db
      .select()
      .from(rubricVersions)
      .where(eq(rubricVersions.requisitionId, posting.requisitionId))
      .orderBy(desc(rubricVersions.versionNumber));
    return jsonOk({ items: rows });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const rubricBodySchema = z.object({
  mode: z.enum(["draft_from_jd", "save"]).default("save"),
  expectedRubricId: z.string().min(1).optional(),
  approve: z.boolean().default(false),
  changeSummary: z.string().max(500).optional(),
  strongFitThreshold: z.number().int().min(50).max(95).optional(),
  potentialFitThreshold: z.number().int().min(30).max(85).optional(),
  mustHaves: z
    .array(
      z.object({
        key: z.string().min(1),
        label: z.string().min(1),
        description: z.string().min(1),
        minYears: z.number().int().min(0).optional(),
        keywords: z.array(z.string()).optional(),
      })
    )
    .optional(),
  criteria: z
    .array(
      z.object({
        key: z.string().min(1),
        name: z.string().min(1),
        weight: z.number().int().min(1).max(100),
        evidenceGuide: z.string().min(1),
        anchors: z.object({
          "0": z.string().min(1),
          "1": z.string().min(1),
          "2": z.string().min(1),
          "3": z.string().min(1),
          "4": z.string().min(1),
        }),
        keywords: z.array(z.string()).optional(),
      })
    )
    .optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    // Authenticate BEFORE any DB lookup to prevent unauthenticated posting-ID enumeration
    await requireStaffRequest(req, { roles: ["admin", "recruiter", "hiring_manager"] }, "rubric:auth");
    const { id: postingId } = await context.params;
    const parsed = await parseStrictJson(req, rubricBodySchema, {
      skipInjectionScanFields: ["mustHaves", "criteria", "changeSummary"],
    });
    const db = await getDb();
    const pRows = await db.select().from(postings).where(eq(postings.id, postingId)).limit(1);
    const posting = pRows[0];
    if (!posting || !posting.requisitionId) {
      throw new DomainError(404, "REQUISITION_NOT_FOUND", "No requisition linked to this posting.");
    }

    const { session } = await requireStaffRequest(
      req,
      {
        roles: ["admin", "recruiter", "hiring_manager"],
        requireApproveRubric: parsed.approve,
        requisitionId: posting.requisitionId,
      },
      parsed.approve ? "rubric:approve" : "rubric:draft"
    );

    if (parsed.mode === "draft_from_jd") {
      const profRows = await db.select().from(roleProfiles).where(eq(roleProfiles.id, posting.profileId)).limit(1);
      if (!profRows[0]) throw new DomainError(404, "PROFILE_NOT_FOUND", "Role profile not found.");
      const drafted = draftRubricFromProfile(profRows[0]);
      const saved = await saveAndApproveRubric({
        requisitionId: posting.requisitionId,
        mustHaves: drafted.mustHaves,
        criteria: drafted.criteria,
        changeSummary: "Drafted from approved job description",
        approve: false,
        actor: session,
      });
      return jsonOk({ rubric: saved }, 201);
    }

    const saved = await saveAndApproveRubric({
      requisitionId: posting.requisitionId,
      expectedRubricId: parsed.expectedRubricId,
      mustHaves: parsed.mustHaves || [],
      criteria: parsed.criteria || [],
      strongFitThreshold: parsed.strongFitThreshold,
      potentialFitThreshold: parsed.potentialFitThreshold,
      changeSummary: parsed.changeSummary,
      approve: parsed.approve,
      actor: session,
    });
    if (parsed.approve) scheduleLocalWorkerDrain();
    return jsonOk({ rubric: saved }, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}

