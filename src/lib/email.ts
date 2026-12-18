import fs from "fs";
import path from "path";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import { emailEvents, emailMessages } from "@/db/schema";
import { newId, verifyHmacSha256 } from "./crypto";
import {
  getAppOrigin,
  getEmailFrom,
  getEmailReplyTo,
  getEmailWebhookSecret,
  getMailSinkRoot,
  getSecurityAlertFrom,
  isEmailTestSinkOnly,
  isSecurityEmailDryRun,
} from "./env";
import { logSecurityWarn } from "./security/logger";

export { renderEmailTemplate, type EmailTemplateName } from "./email-templates";

/**
 * Checks whether a recipient has a prior permanent bounce or complaint (PRD Sec 10).
 */
export async function isRecipientSuppressed(recipientEmail: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select({ id: emailMessages.id })
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.recipientEmail, recipientEmail.trim().toLowerCase()),
        inArray(emailMessages.status, ["bounced", "complained"])
      )
    )
    .limit(1);
  return rows.length > 0;
}

export async function dispatchEmailMessage(messageId: string, attachment?: { filename: string; content: string }): Promise<{
  status: "sent" | "suppressed" | "failed";
  providerMessageId?: string;
  error?: string;
}> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(emailMessages)
    .where(eq(emailMessages.id, messageId))
    .limit(1);
  const msg = rows[0];
  if (!msg) return { status: "failed", error: "Message not found" };
  if (msg.status === "suppressed" || msg.status === "sent" || msg.status === "delivered") {
    return { status: msg.status === "suppressed" ? "suppressed" : "sent", providerMessageId: msg.providerMessageId ?? undefined };
  }

  if (msg.templateName === "aegis_security_report" && !attachment) {
    return { status: "failed", error: "A security report requires its original PDF." };
  }
  const attachments = attachment ? [attachment] : undefined;
  const isSecurityEmail = msg.templateName.startsWith("aegis_");
  const isCriticalSecurityAlert =
    msg.templateName === "aegis_critical_alert" ||
    msg.templateName === "aegis_manual_action" ||
    msg.templateName === "aegis_storm_digest";

  // Stop repeated sends after a permanent bounce or complaint (never suppress critical admin alerts)
  if (!isCriticalSecurityAlert && (await isRecipientSuppressed(msg.recipientEmail))) {
    await db
      .update(emailMessages)
      .set({
        status: "suppressed",
        errorMessage: "Suppressed due to prior permanent bounce or complaint.",
        updatedAt: new Date(),
      })
      .where(eq(emailMessages.id, messageId));
    return { status: "suppressed" };
  }

  // Optional failure injection hook for A11 resilience testing
  if (process.env.SIMULATE_EMAIL_OUTAGE === "true") {
    throw new Error("Simulated email provider outage");
  }

  // Dry-run mode for security alert testing: render & log redacted summary without external send
  if (isSecurityEmail && isSecurityEmailDryRun()) {
    const providerMessageId = `dryrun_${msg.id}`;
    logSecurityWarn("aegis_security_email_dry_run", {
      messageId: msg.id,
      templateName: msg.templateName,
      incidentId: msg.incidentId ?? null,
      subject: msg.subject,
    });
    await db
      .update(emailMessages)
      .set({
        status: "sent",
        providerMessageId,
        sentAt: new Date(),
        errorMessage: "SECURITY_EMAIL_DRY_RUN=true (logged without sending)",
        updatedAt: new Date(),
      })
      .where(eq(emailMessages.id, messageId));
    return { status: "sent", providerMessageId };
  }

  const fromAddress = isSecurityEmail ? getSecurityAlertFrom() : getEmailFrom();
  const originHost = (() => {
    try {
      return new URL(getAppOrigin()).hostname;
    } catch {
      return "qfl-careers.local";
    }
  })();
  const mergedHeaders: Record<string, string> = {
    ...(isSecurityEmail
      ? {
          "Auto-Submitted": "auto-generated",
          "Message-ID": `<${msg.id}@${originHost}>`,
          ...(isCriticalSecurityAlert ? { "X-Priority": "1", Importance: "high" } : {}),
        }
      : {}),
    ...(msg.headersJson || {}),
  };

  const useSink = isEmailTestSinkOnly();
  let providerMessageId: string;

  if (useSink) {
    providerMessageId = `local_${msg.id}`;
    const sinkDir = getMailSinkRoot();
    fs.mkdirSync(sinkDir, { recursive: true });
    fs.writeFileSync(
      path.join(sinkDir, `${msg.id}.json`),
      JSON.stringify(
        {
          id: msg.id,
          deliveryKey: msg.deliveryKey,
          from: fromAddress,
          replyTo: getEmailReplyTo(),
          to: msg.recipientEmail,
          subject: msg.subject,
          headers: mergedHeaders,
          attachments,
          textBody: msg.textBody,
          htmlBody: msg.htmlBody,
          templateName: msg.templateName,
          templateVersion: msg.templateVersion,
          sentAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
  } else {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal:
        attachment || msg.templateName === "staff_invite" || isCriticalSecurityAlert
          ? AbortSignal.timeout(8000)
          : undefined,
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": msg.deliveryKey,
      },
      body: JSON.stringify({
        from: fromAddress,
        reply_to: getEmailReplyTo(),
        to: [msg.recipientEmail],
        subject: msg.subject,
        html: msg.htmlBody,
        text: msg.textBody,
        attachments,
        ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Resend HTTP ${res.status}: ${body.slice(0, 200)}`);
    }
    const data = (await res.json()) as { id?: string };
    providerMessageId = data.id || `resend_${msg.id}`;
  }

  await withTransaction(async (tx) => {
    const scrubTemp = msg.templateName === "staff_invite" || msg.templateName === "staff_reset";
    await tx
      .update(emailMessages)
      .set({
        status: "sent",
        providerMessageId,
        sentAt: new Date(),
        errorMessage: null,
        updatedAt: new Date(),
        ...(scrubTemp
          ? {
              textBody: msg.textBody.replace(/\b[a-f0-9]{32}\b/g, "[REDACTED_AFTER_SEND]"),
              htmlBody: msg.htmlBody.replace(/\b[a-f0-9]{32}\b/g, "[REDACTED_AFTER_SEND]"),
            }
          : {}),
      })
      .where(eq(emailMessages.id, messageId));

    await tx
      .insert(emailEvents)
      .values({
        id: newId("eevt"),
        emailMessageId: messageId,
        providerEventId: `send_${providerMessageId}`,
        eventType: "sent",
        occurredAt: new Date(),
      })
      .onConflictDoNothing();
  });

  return { status: "sent", providerMessageId };
}

const STATUS_RANK: Record<string, number> = {
  queued: 0,
  sent: 1,
  delivered: 2,
  bounced: 3,
  complained: 3,
  suppressed: 3,
  failed: 1,
};

/**
 * Verifies webhook HMAC signature, deduplicates events, and prevents out-of-order status regressions (A14).
 */
export async function handleEmailWebhook(
  rawBody: string,
  signatureHeader: string | null
): Promise<{ accepted: boolean; duplicate?: boolean; status?: string }> {
  const secret = getEmailWebhookSecret();
  if (!signatureHeader || !verifyHmacSha256(secret, rawBody, signatureHeader)) {
    throw new Error("INVALID_WEBHOOK_SIGNATURE");
  }

  const rawParsed = JSON.parse(rawBody) as Record<string, unknown>;
  const allowedEventTypes = new Set(["sent", "delivered", "bounced", "complained", "failed"]);
  if (
    !rawParsed ||
    typeof rawParsed !== "object" ||
    typeof rawParsed.providerEventId !== "string" ||
    rawParsed.providerEventId.length < 1 ||
    rawParsed.providerEventId.length > 200 ||
    typeof rawParsed.providerMessageId !== "string" ||
    rawParsed.providerMessageId.length < 1 ||
    rawParsed.providerMessageId.length > 200 ||
    typeof rawParsed.eventType !== "string" ||
    !allowedEventTypes.has(rawParsed.eventType)
  ) {
    throw new Error("INVALID_WEBHOOK_PAYLOAD");
  }
  const payload = {
    providerEventId: rawParsed.providerEventId,
    providerMessageId: rawParsed.providerMessageId,
    eventType: rawParsed.eventType as "sent" | "delivered" | "bounced" | "complained" | "failed",
    occurredAt: typeof rawParsed.occurredAt === "string" ? rawParsed.occurredAt : undefined,
  };

  return withTransaction(async (tx) => {
    const existingEvent = await tx
      .select({ id: emailEvents.id })
      .from(emailEvents)
      .where(eq(emailEvents.providerEventId, payload.providerEventId))
      .limit(1);
    if (existingEvent.length > 0) {
      return { accepted: true, duplicate: true };
    }

    const msgRows = await tx
      .select()
      .from(emailMessages)
      .where(eq(emailMessages.providerMessageId, payload.providerMessageId))
      .limit(1);
    const msg = msgRows[0];
    if (!msg) {
      return { accepted: false };
    }

    await tx.insert(emailEvents).values({
      id: newId("eevt"),
      emailMessageId: msg.id,
      providerEventId: payload.providerEventId,
      eventType: payload.eventType,
      occurredAt: payload.occurredAt ? new Date(payload.occurredAt) : new Date(),
      rawPayload: payload as unknown as Record<string, unknown>,
    });

    const curRank = STATUS_RANK[msg.status] ?? 0;
    const nextRank = STATUS_RANK[payload.eventType] ?? 0;
    let finalStatus = msg.status;
    if (nextRank >= curRank) {
      finalStatus = payload.eventType;
      await tx
        .update(emailMessages)
        .set({ status: finalStatus, updatedAt: new Date() })
        .where(eq(emailMessages.id, msg.id));
    }

    return { accepted: true, duplicate: false, status: finalStatus };
  });
}

