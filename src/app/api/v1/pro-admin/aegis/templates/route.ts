import { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { emailMessages } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { dispatchEmailMessage } from "@/lib/email";
import { renderSampleAegisTemplates, type AegisEmailTemplateName } from "@/lib/aegis-email-templates";
import { getAppOrigin } from "@/lib/env";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseStrictJson } from "@/lib/security/input-guard";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sendTestSchema = z
  .object({
    template: z.enum([
      "aegis_critical_alert",
      "aegis_auto_resolved",
      "aegis_manual_action",
      "aegis_storm_digest",
    ]),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { roles: ["admin"], requireAegisView: true }, "aegis:templates:preview");
    const samples = renderSampleAegisTemplates(getAppOrigin(), true);
    return jsonOk({ templates: samples });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin"], requireAegisView: true },
      "aegis:templates:send_test"
    );

    const rl = checkRateLimit(`aegis_test_email:${session.userId}`, 5, 10 * 60_000, {
      ip,
      userId: session.userId,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Test email rate limit reached (max 5 per 10 minutes)." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = await parseStrictJson(req, sendTestSchema);
    const samples = renderSampleAegisTemplates(getAppOrigin(), true);
    const rendered = samples[parsed.template as AegisEmailTemplateName];

    const db = await getDb();
    const mailId = newId("mail");
    await db.insert(emailMessages).values({
      id: mailId,
      deliveryKey: `aegis_test:${session.userId}:${parsed.template}:${Date.now()}`,
      applicationId: null,
      incidentId: null,
      recipientUserId: session.userId,
      recipientEmail: session.email,
      recipientName: session.name,
      templateName: parsed.template,
      templateVersion: rendered.templateVersion,
      subject: rendered.subject,
      htmlBody: rendered.htmlBody,
      textBody: rendered.textBody,
      variables: { test: "true" },
      headersJson: { "Auto-Submitted": "auto-generated" },
      status: "queued",
    });

    const result = await dispatchEmailMessage(mailId);
    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "aegis:send_test_email",
      entityType: "email_message",
      entityId: mailId,
      metadata: { template: parsed.template, status: result.status },
      ipAddress: ip,
    });

    return jsonOk({ sent: result.status === "sent", status: result.status, mailId, subject: rendered.subject });
  } catch (err) {
    return handleApiError(err, req);
  }
}
