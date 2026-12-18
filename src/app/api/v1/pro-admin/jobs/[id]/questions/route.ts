import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { postings } from "@/db/schema";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { requireStaffRequest } from "@/lib/auth";
import { DomainError, updatePostingQuestions } from "@/services/jobs-service";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";

export const runtime = "nodejs";

const questionItemSchema = z.object({
  type: z.enum(["short_text", "long_text", "numeric", "single_choice", "multi_choice"]),
  prompt: z.string().trim().min(5).max(1000),
  helpText: z.string().max(500).optional(),
  options: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  required: z.boolean().default(true),
  maxLength: z.number().int().min(10).max(5000).optional(),
  minVal: z.number().int().optional(),
  maxVal: z.number().int().optional(),
  privateGradingGuidance: z.string().max(1500).optional(),
  criterionKey: z.string().max(100).optional(),
}).superRefine((q, ctx) => {
  if (q.type.endsWith("_choice") && (!q.options || q.options.length < 2 || new Set(q.options).size !== q.options.length)) {
    ctx.addIssue({ code: "custom", message: "Provide at least two different options with no duplicates." });
  }
  if (q.type === "numeric" && q.minVal !== undefined && q.maxVal !== undefined && q.minVal > q.maxVal) {
    ctx.addIssue({ code: "custom", message: "The minimum cannot exceed the maximum." });
  }
});

const field = z.string().trim().min(1).max(250);
const paragraph = z.string().trim().min(1).max(5000);
const bullets = z.array(paragraph).max(50);
const description = z.object({
  title: field, department: field, productLine: field, location: field, workPattern: field,
  workArrangement: z.enum(["on_site","hybrid","remote"]), engagement: field, reportsTo: field,
  aboutQfl: z.string().trim().max(5000).optional(),
  overview: paragraph,
  responsibilities: z.array(z.object({ section: field, items: bullets.min(1) })).min(1).max(30),
  requiredQualifications: bullets.min(1), preferredExperience: bullets,
  performanceMeasures: z.array(z.object({ metric: field, description: paragraph })).max(30),
  decisionAuthority: z.string().trim().max(5000).optional(),
  whyJoinQfl: z.string().trim().max(5000).optional(),
  approvedTimeline: z.string().trim().max(1000).optional(),
  compensationDisplay: z.object({
    summaryText: z.string().trim().min(1).max(600),
    relocationPolicy: z.string().trim().max(2000).optional(),
    negotiable: z.boolean().optional(),
  }).optional(),
});

const bodySchema = z.object({
  description: description.optional(),
  expectedVersionId: z.string().min(1).optional(),
  publishImmediately: z.boolean().optional(),
  keepApproved: z.boolean().optional(),
  questions: z.array(questionItemSchema).min(1).max(15),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    // Authenticate BEFORE DB lookup to prevent unauthenticated posting-ID enumeration
    await requireStaffRequest(req, { roles: ["admin", "recruiter"] }, "posting:update_questions:auth");
    const { id: postingId } = await context.params;
    const parsed = await parseStrictJson(req, bodySchema, {
      skipInjectionScanFields: ["description", "questions"],
    });
    const db = await getDb();
    const rows = await db.select().from(postings).where(eq(postings.id, postingId)).limit(1);
    const posting = rows[0];
    if (!posting) throw new DomainError(404, "POSTING_NOT_FOUND", "Posting not found.");

    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"], requirePublish: parsed.publishImmediately === true, requisitionId: posting.requisitionId },
      "posting:update_questions"
    );

    if (!posting.requisitionId && !getAdminCapabilities(session).canViewPosInterest) {
      throw new DomainError(403, "FORBIDDEN", "Access to this campaign is restricted.");
    }
    const result = await updatePostingQuestions({
      postingId,
      ...parsed,
      stageRevision: !parsed.publishImmediately,
      publishImmediately: parsed.publishImmediately ?? false,
      keepApproved: parsed.keepApproved ?? true,
      actor: session,
    });
    return jsonOk(result, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}

