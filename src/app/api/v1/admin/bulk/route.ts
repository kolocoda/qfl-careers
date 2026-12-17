import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { executeBulkApplicationAction, VALID_STAGES } from "@/services/application-ops-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

const bulkSchema = z.object({
  applicationIds: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(["assign", "tag", "stage"]),
  reviewerId: z.string().optional(),
  tag: z.string().max(40).optional(),
  toStage: z.enum(VALID_STAGES).optional(),
  reason: z.string().max(500).optional(),
  previewOnly: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "applications:bulk");
    const parsed = bulkSchema.parse(await req.json());
    const result = await executeBulkApplicationAction({
      ...parsed,
      actor: session,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

