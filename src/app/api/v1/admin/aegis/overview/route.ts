import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { getAegisOverview, getRuntimeVersionsInventory } from "@/services/aegis-service";
import { getStepUpStatus } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, { requireAegisView: true }, "aegis:overview");
    const [overview, runtimes, stepup] = await Promise.all([
      getAegisOverview(),
      getRuntimeVersionsInventory(),
      getStepUpStatus(session),
    ]);
    return jsonOk({
      overview,
      runtimes,
      stepup,
      canManage: session.role === "admin" || Boolean(session.canManageAegis),
      canViewStaffActivity: session.role === "admin",
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}
