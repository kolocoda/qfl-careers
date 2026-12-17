import { NextRequest } from "next/server";
import { z } from "zod";
import { getRefereeQuestionnaire, submitRefereeResponse } from "@/services/application-ops-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const responseSchema = z.object({
  declined: z.boolean(),
  declineReason: z.string().max(1000).optional(),
  relationshipConfirmed: z.string().max(300).optional(),
  workedTogetherDates: z.string().max(200).optional(),
  rolePerformanceSummary: z.string().max(4000).optional(),
  strengths: z.string().max(2000).optional(),
  concerns: z.string().max(2000).optional(),
  wouldRehire: z.enum(["yes", "with_reservations", "no", "unable_to_say"]).optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const data = await getRefereeQuestionnaire(token);
    if (!data) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Reference link not found." } }, 404);
    }
    return jsonOk(data, 200, { "Cache-Control": "private, no-store" });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const parsed = responseSchema.parse(await req.json());
    const res = await submitRefereeResponse(token, parsed);
    return jsonOk(res, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

