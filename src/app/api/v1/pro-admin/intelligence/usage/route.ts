import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  exportAiUsageCsv,
  getAdminAiUsageDashboard,
  getUserMonthlyUsageSummary,
  upsertAiUserLimit,
} from "@/services/ai-usage-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const scope = sp.get("scope") || "me";
    const format = sp.get("format");

    if (format === "csv") {
      const { session } = await requireStaffRequest(
        req,
        { requireUsageViewAll: true },
        "ai_usage:export"
      );
      const csv = await exportAiUsageCsv(session);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="qfl-ai-usage-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (scope === "admin") {
      const { session } = await requireStaffRequest(
        req,
        { requireUsageViewAll: true },
        "ai_usage:dashboard"
      );
      const dashboard = await getAdminAiUsageDashboard(session);
      return jsonOk(dashboard);
    }

    const { session } = await requireStaffRequest(req, {}, "ai_usage:me");
    const summary = await getUserMonthlyUsageSummary(session.userId);
    return jsonOk(summary);
  } catch (err) {
    return handleApiError(err, req);
  }
}

const limitSchema = z.object({
  userId: z.string().min(1),
  monthlyTokenLimit: z.number().int().min(0).nullable(),
  monthlyCostLimitUsd: z.number().min(0).nullable(),
  dailyTokenLimit: z.number().int().min(0).nullable(),
  allowedModels: z.array(z.string()).nullable(),
  isEnabled: z.boolean(),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireManageAiModels: true },
      "ai_limits:update"
    );
    const parsed = await parseStrictJson(req, limitSchema);
    await upsertAiUserLimit({ ...parsed, actor: session });
    return jsonOk({ ok: true });
  } catch (err) {
    return handleApiError(err, req);
  }
}
