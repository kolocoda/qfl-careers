import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson, parseStrictQuery } from "@/lib/security/input-guard";
import {
  listSecurityEvents,
  renderSecurityEventsCsv,
  updateSecurityEventsStatus,
} from "@/services/aegis-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const getQuerySchema = z
  .object({
    status: z.enum(["all", "active", "acknowledged", "resolved", "false_positive", "blocked"]).optional(),
    type: z.string().max(60).optional(),
    severity: z.enum(["all", "low", "medium", "high", "critical"]).optional(),
    ip: z.string().max(64).optional(),
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(5000).optional(),
    format: z.enum(["json", "csv"]).optional(),
  })
  .strict();

const patchSchema = z
  .object({
    eventIds: z.array(z.string().min(1).max(80)).min(1).max(100),
    status: z.enum(["active", "acknowledged", "resolved", "false_positive", "blocked"]),
    notes: z.string().max(1000).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(req, { requireAegisView: true }, "aegis:events:list");
    const parsed = parseStrictQuery(req, getQuerySchema);

    if (parsed.format === "csv") {
      await requireStepUp(session, "aegis:events:export", ip);
      const data = await listSecurityEvents({ ...parsed, limit: 100, offset: 0 });
      const csv = renderSecurityEventsCsv(data.items);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="aegis-security-events-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const data = await listSecurityEvents(parsed);
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function PATCH(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(req, { requireAegisManage: true }, "aegis:events:update");
    const parsed = await parseStrictJson(req, patchSchema, { skipInjectionScanFields: ["notes"] });
    const res = await updateSecurityEventsStatus({
      ...parsed,
      actor: session,
      ip,
    });
    return jsonOk(res);
  } catch (err) {
    return handleApiError(err, req);
  }
}
