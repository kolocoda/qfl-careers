import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { exportApplicationsCsv } from "@/services/application-ops-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseStrictQuery } from "@/lib/security/input-guard";
import { trackBulkExportExfiltration } from "@/lib/security/exfiltration";
import { requireStepUp } from "@/services/stepup-service";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const exportQuerySchema = z
  .object({
    intakeType: z.enum(["application", "interest"]).optional(),
    requisitionId: z.string().max(80).optional(),
    stage: z.string().max(40).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const { session } = await requireStaffRequest(req, { requireExport: true }, "applications:export");

    // Step-Up OTP required for bulk applicant data export (Phase 3 & Phase 4)
    await requireStepUp(session, "applications:export", ip);

    const rl = checkRateLimit(`export:${session.userId}`, 5, 10 * 60_000, {
      ip,
      userId: session.userId,
      path: req.nextUrl.pathname,
      method: "GET",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Export rate limit exceeded. Please wait." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = parseStrictQuery(req, exportQuerySchema);
    const csv = await exportApplicationsCsv(session, {
      intakeType: parsed.intakeType ?? "application",
      requisitionId: parsed.requisitionId || undefined,
      stage: parsed.stage || undefined,
    });

    const rowCount = Math.max(0, csv.split("\n").length - 1);
    trackBulkExportExfiltration(session, ip, rowCount);

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "applications:export_csv",
      entityType: "export",
      entityId: parsed.requisitionId || "scoped_all",
      metadata: { intakeType: parsed.intakeType ?? "application", stage: parsed.stage ?? null, rowCount },
      ipAddress: ip,
      userAgent: ua,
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
    return handleApiError(err, req);
  }
}
