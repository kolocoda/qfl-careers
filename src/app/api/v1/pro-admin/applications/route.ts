import { applicationFilters } from "@/lib/application-filters";
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { listApplicationsForStaff } from "@/services/application-ops-service";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictQuery } from "@/lib/security/input-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = applicationFilters.extend({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(2147483647).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "applications:list");
    const parsed = parseStrictQuery(req, querySchema);

    const data = await listApplicationsForStaff(session, parsed);
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err, req);
  }
}
