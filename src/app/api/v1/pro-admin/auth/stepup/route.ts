import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { getStepUpStatus } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "auth:stepup:status");
    const status = await getStepUpStatus(session);
    return jsonOk(status);
  } catch (err) {
    return handleApiError(err, req);
  }
}
