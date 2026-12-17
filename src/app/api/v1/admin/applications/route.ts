import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { listApplicationsForStaff } from "@/services/application-ops-service";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictQuery } from "@/lib/security/input-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z
  .object({
    intakeType: z.enum(["application", "interest"]).optional(),
    requisitionId: z.string().max(80).optional(),
    postingId: z.string().max(80).optional(),
    stage: z.string().max(40).optional(),
    tier: z.string().max(40).optional(),
    q: z.string().max(160).optional(),
    minScore: z.coerce.number().min(0).max(100).optional(),
    maxScore: z.coerce.number().min(0).max(100).optional(),
    reviewerId: z.string().max(80).optional(),
    needsAttention: z.enum(["pending", "failed", "manual", "unscored", "all"]).optional(),
    sort: z.enum(["newest", "score_desc"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(10000).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "applications:list");
    const parsed = parseStrictQuery(req, querySchema);

    const data = await listApplicationsForStaff(session, {
      intakeType: parsed.intakeType ?? "application",
      requisitionId: parsed.requisitionId || undefined,
      postingId: parsed.postingId || undefined,
      stage: parsed.stage || undefined,
      tier: parsed.tier || undefined,
      q: parsed.q || undefined,
      minScore: parsed.minScore,
      maxScore: parsed.maxScore,
      reviewerId: parsed.reviewerId || undefined,
      needsAttention: parsed.needsAttention,
      sort: parsed.sort ?? "newest",
      limit: parsed.limit ?? 25,
      offset: parsed.offset ?? 0,
    });

    return jsonOk(data);
  } catch (err) {
    return handleApiError(err, req);
  }
}
