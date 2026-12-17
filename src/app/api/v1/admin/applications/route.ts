import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { listApplicationsForStaff } from "@/services/application-ops-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "applications:list");
    const sp = req.nextUrl.searchParams;
    const intakeParam = sp.get("intakeType");
    const intakeType = intakeParam === "interest" ? "interest" : "application";

    const data = await listApplicationsForStaff(session, {
      intakeType,
      requisitionId: sp.get("requisitionId") || undefined,
      postingId: sp.get("postingId") || undefined,
      stage: sp.get("stage") || undefined,
      tier: sp.get("tier") || undefined,
      q: sp.get("q") || undefined,
      minScore: sp.get("minScore") ? Number(sp.get("minScore")) : undefined,
      maxScore: sp.get("maxScore") ? Number(sp.get("maxScore")) : undefined,
      reviewerId: sp.get("reviewerId") || undefined,
      needsAttention: (sp.get("needsAttention") as "pending" | "failed" | "manual" | "unscored" | "all") || undefined,
      sort: sp.get("sort") === "score_desc" ? "score_desc" : "newest",
      limit: sp.get("limit") ? Number(sp.get("limit")) : 25,
      offset: sp.get("offset") ? Number(sp.get("offset")) : 0,
    });

    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}

