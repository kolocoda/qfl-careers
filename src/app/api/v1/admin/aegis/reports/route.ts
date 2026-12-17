import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db/client";
import { aegisReports } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { generateAegisPdfReport } from "@/services/aegis-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(req, { requireAegisView: true }, "aegis:reports");
    const download = req.nextUrl.searchParams.get("download");

    if (download === "pdf") {
      const reportType =
        req.nextUrl.searchParams.get("type") === "weekly_auto" ? "weekly_auto" : "on_demand";
      const { pdfBuffer, filename } = await generateAegisPdfReport(session, reportType, ip);
      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }

    const db = await getDb();
    const rows = await db
      .select()
      .from(aegisReports)
      .orderBy(desc(aegisReports.createdAt))
      .limit(30);

    return jsonOk({
      reports: rows.map((r) => ({
        ...r,
        sentAt: r.sentAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}
