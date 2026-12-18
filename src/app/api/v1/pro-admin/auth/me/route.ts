import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "auth:me");
    return jsonOk({ user: session });
  } catch (err) {
    return handleApiError(err);
  }
}

