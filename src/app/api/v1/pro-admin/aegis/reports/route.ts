import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db/client";
import { aegisReports } from "@/db/schema";
import { requireStaffRequest, verifyPermission } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { generateAegisPdfReport } from "@/services/aegis-service";

import { z } from "zod";
import { frequencies, periodError } from "@/lib/aegis-report-period";
import { parseStrictJson } from "@/lib/security/input-guard";
import { deliveryMode, reportRecipients, sendReport, validateRecipients } from "@/services/aegis-report";
import { requireStepUp } from "@/services/stepup-service";
import { DomainError } from "@/services/jobs-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(req, { requireAegisView: true }, "aegis:reports");
    if (req.nextUrl.searchParams.has("recipients")) {
      await verifyPermission(session, { requireAegisManage: true }, "aegis:reports:recipients");
      return jsonOk({ recipients: await reportRecipients(), mode: deliveryMode() }, 200, noStore);
    }
    if (req.nextUrl.searchParams.get("download") === "pdf") {
      return pdfResponse(await generateAegisPdfReport(session, "on_demand", ip));
    }

    const db = await getDb();
    const rows = await db.select().from(aegisReports).orderBy(desc(aegisReports.createdAt)).limit(30);

    return jsonOk(
      {
        reports: rows.map((r) => ({
          ...r,
          sentAt: r.sentAt?.toISOString() ?? null,
          createdAt: r.createdAt.toISOString(),
        })),
      },
      200,
      noStore,
    );
  } catch (err) {
    return handleApiError(err, req);
  }
}

const noStore = { "Cache-Control": "private, no-store" };
function pdfResponse(
  report: { pdfBuffer: Buffer; filename: string },
  delivery?: Awaited<ReturnType<typeof sendReport>>,
) {
  return new NextResponse(new Uint8Array(report.pdfBuffer), {
    headers: {
      ...noStore,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${report.filename}"`,
      "X-Content-Type-Options": "nosniff",
      ...(delivery ? { "X-Aegis-Delivery": encodeURIComponent(JSON.stringify(delivery)) } : {}),
    },
  });
}

const periodFields = { frequency: z.enum(frequencies), from: z.iso.date(), to: z.iso.date() };
const schema = z.discriminatedUnion("action", [
  z.object({ ...periodFields, action: z.literal("download") }).strict(),
  z
    .object({
      ...periodFields,
      action: z.literal("email"),
      recipientIds: z.array(z.string().min(1).max(80)).min(1).max(200),
    })
    .strict(),
]);

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const { session } = await requireStaffRequest(req, { requireAegisView: true }, "aegis:reports");
    const input = await parseStrictJson(req, schema);
    const { frequency, from, to } = input;
    const period = { frequency, from, to };
    const error = periodError(period);
    if (error) throw new DomainError(400, "INVALID_PERIOD", error);
    if (input.action === "download") {
      return pdfResponse(await generateAegisPdfReport(session, "on_demand", ip, period));
    }
    await verifyPermission(session, { requireAegisManage: true }, "aegis:reports:email");
    await requireStepUp(session, "aegis:reports:email", ip);
    const recipients = await validateRecipients(input.recipientIds);
    const distribution =
      deliveryMode() === "live" ? `Email · ${recipients.length} selected` : "Test · no external mail";
    const report = await generateAegisPdfReport(session, "on_demand", ip, period, distribution);
    return pdfResponse(report, await sendReport(session, recipients, report, period, ip));
  } catch (err) {
    return handleApiError(err, req);
  }
}
