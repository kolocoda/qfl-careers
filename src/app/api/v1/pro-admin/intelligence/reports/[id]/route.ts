import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  getSavedReportById,
  mutateSavedReport,
  renderReportSpecAsCsv,
} from "@/services/intelligence-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(req, {}, "intelligence:report:get");
    const report = await getSavedReportById(id, session);

    if (req.nextUrl.searchParams.get("format") === "csv") {
      const csv = renderReportSpecAsCsv(report.specJson);
      const safeName = report.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48) || "report";
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="qfl-report-${safeName}.csv"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    return jsonOk({ report });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const patchSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rename"), title: z.string().min(2).max(140) }),
  z.object({ action: z.literal("rerun") }),
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:report:update"
    );
    const parsed = await parseStrictJson(req, patchSchema, { skipInjectionScanFields: ["title"] });
    const report = await mutateSavedReport(
      id,
      session,
      parsed.action === "rename" ? { type: "rename", title: parsed.title } : { type: "rerun" }
    );
    return jsonOk({ report });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:report:delete"
    );
    await mutateSavedReport(id, session, { type: "delete" });
    return jsonOk({ deleted: true });
  } catch (err) {
    return handleApiError(err, req);
  }
}
