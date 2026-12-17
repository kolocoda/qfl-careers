import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { postings, postingVersions, questions, requisitions, roleProfiles, rubricVersions } from "@/db/schema";
import { getScopedRequisitionIds, requireStaffRequest } from "@/lib/auth";
import { createRequisitionAndPostingFromProfile } from "@/services/jobs-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "jobs:list");
    const scopedReqIds = await getScopedRequisitionIds(session);
    const db = await getDb();

    const rows = await db
      .select({
        posting: postings,
        version: postingVersions,
        req: requisitions,
        profile: roleProfiles,
      })
      .from(postings)
      .innerJoin(postingVersions, eq(postings.currentVersionId, postingVersions.id))
      .innerJoin(roleProfiles, eq(postings.profileId, roleProfiles.id))
      .leftJoin(requisitions, eq(postings.requisitionId, requisitions.id))
      .orderBy(desc(postings.updatedAt));

    const filtered = rows.filter((r) => {
      if (scopedReqIds === null) return true;
      if (r.posting.requisitionId && scopedReqIds.includes(r.posting.requisitionId)) return true;
      return r.posting.intakeType === "interest" && session.role === "recruiter";
    });

    const allQuestions = await db.select().from(questions);
    const allRubrics = await db.select().from(rubricVersions);

    const items = filtered.map((r) => ({
      posting: r.posting,
      version: r.version,
      requisition: r.req,
      profileSourceId: r.profile.sourceId,
      profileClassification: r.profile.classification,
      questions: allQuestions
        .filter((q) => q.postingVersionId === r.version.id)
        .sort((a, b) => a.position - b.position),
      rubrics: r.req
        ? allRubrics
            .filter((rub) => rub.requisitionId === r.req!.id)
            .sort((a, b) => b.versionNumber - a.versionNumber)
        : [],
    }));

    return jsonOk({ items, total: items.length });
  } catch (err) {
    return handleApiError(err);
  }
}

const createSchema = z.object({
  profileId: z.string().min(1),
  headcountTarget: z.number().int().min(1).max(200).optional(),
  cycle: z.string().min(2).max(40).optional(),
  budgetApprovalRef: z.string().max(120).optional(),
  slug: z.string().min(3).max(80).optional(),
  salaryMin: z.number().int().positive().optional(),
  salaryMax: z.number().int().positive().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"] },
      "jobs:create"
    );
    const parsed = createSchema.parse(await req.json());
    const result = await createRequisitionAndPostingFromProfile({
      ...parsed,
      actor: session,
    });
    return jsonOk(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

