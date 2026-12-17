import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { postings } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { DomainError, updatePostingQuestions } from "@/services/jobs-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

const questionItemSchema = z.object({
  type: z.enum(["short_text", "long_text", "numeric", "single_choice", "multi_choice"]),
  prompt: z.string().min(5).max(1000),
  helpText: z.string().max(500).optional(),
  options: z.array(z.string().min(1)).optional(),
  required: z.boolean().default(true),
  maxLength: z.number().int().min(10).max(5000).optional(),
  minVal: z.number().int().optional(),
  maxVal: z.number().int().optional(),
  privateGradingGuidance: z.string().max(1500).optional(),
  criterionKey: z.string().max(100).optional(),
});

const bodySchema = z.object({
  questions: z.array(questionItemSchema).min(1).max(15),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: postingId } = await context.params;
    const db = await getDb();
    const rows = await db.select().from(postings).where(eq(postings.id, postingId)).limit(1);
    const posting = rows[0];
    if (!posting) throw new DomainError(404, "POSTING_NOT_FOUND", "Posting not found.");

    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"], requisitionId: posting.requisitionId },
      "posting:update_questions"
    );

    const parsed = bodySchema.parse(await req.json());
    const result = await updatePostingQuestions({
      postingId,
      questions: parsed.questions,
      actor: session,
    });
    return jsonOk(result, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

