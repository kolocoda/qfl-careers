import { requireStepUp } from "@/services/stepup-service";
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { executeBulkApplicationAction, VALID_STAGES } from "@/services/application-ops-service";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";

export const runtime = "nodejs";

const bulkSchema = z
  .object({
    applicationIds: z.array(z.string().min(1).max(80)).min(1).max(100),
    action: z.enum(["assign", "tag", "stage"]),
    reviewerId: z.string().max(80).optional(),
    tag: z.string().max(40).optional(),
    toStage: z.enum(VALID_STAGES).optional(),
    reason: z.string().max(500).optional(),
    previewOnly: z.boolean().default(false),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "applications:bulk");
    const parsed = await parseStrictJson(req, bulkSchema);
    if (parsed.action === "stage" && !parsed.previewOnly) await requireStepUp(session, "application:bulk_decision");
    const result = await executeBulkApplicationAction({
      ...parsed,
      actor: session,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err, req);
  }
}
