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
  isEmailTestSinkOnly,
} from "./env";

export type EmailTemplateName =
  | "application_received"
  | "interest_registered"
  | "duplicate_receipt"
  | "shortlist_update"
  | "interview_invite"
  | "rejection_notice"
  | "pos_funded_invite"
  | "reference_request"
  | "staff_invite"
  | "privacy_verification"
  | "worker_alert";

interface RenderedEmail {
  templateName: EmailTemplateName;
  templateVersion: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  variables: Record<string, string>;
}

const TEMPLATES: Record<
  EmailTemplateName,
  { version: string; subject: string; text: string }
> = {
  application_received: {
    version: "1.0",
    subject: "Application received — {{role}} at Quantum Forge Labs",
    text: `Hello {{candidateName}},

Thank you for applying for {{role}} at Quantum Forge Labs. We received your CV and answers.

Your reference is {{reference}}.

Our recruitment team will review your application and contact you if you progress to the next stage.{{timelineNote}}

If you need to update your submission or request assistance, reply to this email quoting your reference.

Quantum Forge Labs Careers · Enugu, Nigeria
{{appOrigin}}`,
  },
  interest_registered: {
    version: "1.0",
    subject: "Expression of interest registered — {{role}} (Proposed role)",
    text: `Hello {{candidateName}},

Thank you for registering your interest in {{role}} at Quantum Forge Labs.

This proposed position is subject to funding and approval. If recruitment opens, we may invite you to review the confirmed terms and submit a full application.

Your reference is {{reference}}.

Quantum Forge Labs Careers · Enugu, Nigeria
{{appOrigin}}`,
  },
  duplicate_receipt: {
    version: "1.0",
    subject: "Your existing submission for {{role}} — Quantum Forge Labs",
    text: `Hello {{candidateName}},

We received a further submission attempt for {{role}} at Quantum Forge Labs. An active submission for this hiring cycle is already recorded under reference {{reference}}.

If you need to correct your CV or details, please contact our recruitment team quoting {{reference}}.

Quantum Forge Labs Careers · Enugu, Nigeria
{{appOrigin}}`,
  },
  shortlist_update: {
    version: "1.0",
    subject: "Update on your application for {{role}} — Quantum Forge Labs",
    text: `Hello {{candidateName}},

Thank you for your interest in {{role}} at Quantum Forge Labs (Reference: {{reference}}).

{{customMessage}}

Quantum Forge Labs Recruitment Team`,
  },
  interview_invite: {
    version: "1.0",
    subject: "Interview invitation — {{role}} at Quantum Forge Labs",
    text: `Hello {{candidateName}},

We would like to invite you to an interview for {{role}} at Quantum Forge Labs (Reference: {{reference}}).

{{customMessage}}

Please reply to confirm your availability.

Quantum Forge Labs Recruitment Team`,
  },
  rejection_notice: {
    version: "1.0",
    subject: "Update on your application for {{role}} — Quantum Forge Labs",
    text: `Hello {{candidateName}},

Thank you for taking the time to apply for {{role}} at Quantum Forge Labs (Reference: {{reference}}).

{{customMessage}}

We appreciate your interest in Quantum Forge Labs and wish you every success.

Quantum Forge Labs Recruitment Team`,
  },
  pos_funded_invite: {
    version: "1.0",
    subject: "Now open: {{role}} at Quantum Forge Labs — Invitation to apply",
    text: `Hello {{candidateName}},

You previously registered your interest in {{role}} at Quantum Forge Labs. Funding and terms for this role have now been confirmed, and recruitment is open.

Please review the confirmed role terms and submit your formal application here:
{{applyUrl}}

Your previous expression of interest remains on file separately.

Quantum Forge Labs Recruitment Team`,
  },
  reference_request: {
    version: "1.0",
    subject: "Professional reference request for {{candidateName}} — Quantum Forge Labs",
    text: `Hello {{refereeName}},

{{candidateName}} has listed you as a professional referee with permission for their application for {{role}} at Quantum Forge Labs.

Please complete our short, confidential reference questionnaire (or decline) using this single-use link before {{expiresAt}}:
{{referenceUrl}}

Your response will only be visible to authorised Quantum Forge Labs hiring staff.

Quantum Forge Labs Recruitment Team`,
  },
  staff_invite: {
    version: "1.0",
    subject: "You have been invited to QFL Careers Recruitment Workspace",
    text: `Hello {{staffName}},

You have been invited to the Quantum Forge Labs Careers workspace as {{role}}.

Sign in at: {{loginUrl}}
{{setupNote}}

Quantum Forge Labs Administration`,
  },
  privacy_verification: {
    version: "1.0",
    subject: "Confirm your recruitment privacy request — Quantum Forge Labs",
    text: `Hello {{requesterName}},

We received a {{requestType}} request regarding recruitment records associated with this email address.

To confirm this request so our privacy team can process it, please open the link below:
{{verifyUrl}}

If you did not submit this request, you may safely ignore this email.

Quantum Forge Labs Privacy Team`,
  },
  worker_alert: {
    version: "1.0",
    subject: "[QFL Careers Ops] Background task alert: {{topic}}",
    text: `Operational alert for QFL Careers:

Topic: {{topic}}
Operation Key: {{operationKey}}
Error: {{error}}

Inspect pipeline health at: {{pipelineUrl}}`,
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders a versioned email template and blocks any unresolved placeholders (PRD Sec 10).
 */
export function renderEmailTemplate(
  templateName: EmailTemplateName,
  variables: Record<string, string>
): RenderedEmail {
  const tpl = TEMPLATES[templateName];
  const merged: Record<string, string> = {
    appOrigin: getAppOrigin(),
    timelineNote: "",
    ...variables,
  };

  const replaceVars = (str: string) =>
    str.replace(/\{\{(\w+)\}\}/g, (match, key) => {
      if (Object.prototype.hasOwnProperty.call(merged, key)) {
        return merged[key];
      }
      return match;
    });

  const subject = replaceVars(tpl.subject);
  const textBody = replaceVars(tpl.text);

  // Block unresolved placeholders
  if (/\{\{\w+\}\}/.test(subject) || /\{\{\w+\}\}/.test(textBody)) {
    throw new Error(`Unresolved template placeholder in ${templateName}`);
  }

  const paragraphs = textBody
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.55;color:#1e293b;">${escapeHtml(p).replace(/\n/g, "<br/>")}</p>`)
    .join("");

  const htmlBody = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
      <div style="background:#0c1217;padding:20px 24px;border-bottom:3px solid #ea580c;">
        <div style="color:#ffffff;font-weight:700;font-size:15px;letter-spacing:0.06em;">QUANTUM FORGE LABS · CAREERS</div>
      </div>
      <div style="padding:24px;">${paragraphs}</div>
    </div>
  </body>
</html>`;

  return {
    templateName,
    templateVersion: tpl.version,
    subject,
    textBody,
    htmlBody,
    variables: merged,
  };
}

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

export async function dispatchEmailMessage(messageId: string): Promise<{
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

  // Stop repeated sends after a permanent bounce or complaint
  if (await isRecipientSuppressed(msg.recipientEmail)) {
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
          from: getEmailFrom(),
          replyTo: getEmailReplyTo(),
          to: msg.recipientEmail,
          subject: msg.subject,
          textBody: msg.textBody,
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
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": msg.deliveryKey,
      },
      body: JSON.stringify({
        from: getEmailFrom(),
        reply_to: getEmailReplyTo(),
        to: [msg.recipientEmail],
        subject: msg.subject,
        html: msg.htmlBody,
        text: msg.textBody,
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
    await tx
      .update(emailMessages)
      .set({
        status: "sent",
        providerMessageId,
        sentAt: new Date(),
        errorMessage: null,
        updatedAt: new Date(),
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

  const payload = JSON.parse(rawBody) as {
    providerEventId: string;
    providerMessageId: string;
    eventType: "sent" | "delivered" | "bounced" | "complained" | "failed";
    occurredAt?: string;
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

