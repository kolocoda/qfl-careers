import { NextRequest, NextResponse } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { exportApplicationsCsv } from "@/services/application-ops-service";
import { handleApiError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, { requireExport: true }, "applications:export");
    const sp = req.nextUrl.searchParams;
    const csv = await exportApplicationsCsv(session, {
      intakeType: sp.get("intakeType") === "interest" ? "interest" : "application",
      requisitionId: sp.get("requisitionId") || undefined,
      stage: sp.get("stage") || undefined,
    });

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="qfl-careers-export-${new Date().toISOString().slice(0, 10)}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

