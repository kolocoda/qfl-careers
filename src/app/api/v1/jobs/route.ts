import { NextRequest } from "next/server";
import { listPublicPostings } from "@/services/jobs-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const intakeParam = sp.get("type") || sp.get("intakeType");
    const intakeType = intakeParam === "interest" ? "interest" : "application";

    const data = await listPublicPostings({
      intakeType,
      q: sp.get("q") || undefined,
      department: sp.get("department") || undefined,
      productLine: sp.get("productLine") || undefined,
      workArrangement: sp.get("workArrangement") || undefined,
      engagement: sp.get("engagement") || undefined,
      limit: sp.get("limit") ? Number(sp.get("limit")) : 20,
      offset: sp.get("cursor") ? Number(sp.get("cursor")) : sp.get("offset") ? Number(sp.get("offset")) : 0,
    });

    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}

