import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { listSavedReports } from "@/services/intelligence-service";
import { executeAiTool, toolSchemas } from "@/services/ai-tools-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "intelligence:reports:list");
    const reports = await listSavedReports(session);
    return jsonOk({ reports });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:reports:create"
    );
    const parsed = await parseStrictJson(req, toolSchemas.create_report, {
      skipInjectionScanFields: ["title", "summary"],
    });
    const result = await executeAiTool("create_report", parsed, { session });
    return jsonOk(result.data, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}
