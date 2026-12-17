import { and, eq, gte, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { applications, fraudFlags } from "@/db/schema";
import { newId, normaliseEmail } from "@/lib/crypto";
import { emitSecurityEvent } from "@/services/security-events-service";

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "temp-mail.org",
  "10minutemail.com",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
  "sharklasers.com",
  "getnada.com",
  "dispostable.com",
  "fakeinbox.com",
  "maildrop.cc",
]);

/**
 * Verifies a Cloudflare Turnstile token when `TURNSTILE_SECRET_KEY` is configured.
 * Fails closed when configured and token is missing/invalid; gracefully no-ops when unconfigured in local dev.
 */
export async function verifyTurnstileIfConfigured(
  token: string | undefined,
  remoteIp: string
): Promise<{ ok: boolean; reason?: string }> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return { ok: true };
  if (!token || token.trim().length < 10) {
    return { ok: false, reason: "Verification challenge required." };
  }

  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", token.trim());
    form.set("remoteip", remoteIp);

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ok: false, reason: "Bot verification service error." };
    const data = (await res.json()) as { success?: boolean };
    if (!data.success) {
      return { ok: false, reason: "Bot verification failed. Please retry." };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Bot verification unavailable." };
  }
}

/**
 * Evaluates a committed application/interest for fraud & spam indicators (Phase 3 & Phase 6.2).
 * Records rows in `fraud_flags` and emits AEGIS `bot_activity` when anomalous patterns occur.
 */
export async function evaluateApplicationFraud(input: {
  applicationId?: string;
  receiptRef?: string;
  email: string;
  fullName: string;
  phone: string;
  ip: string;
  formStartedAtMs?: number;
}): Promise<string[]> {
  const flaggedTypes: string[] = [];
  const db = await getDb();
  let appId = input.applicationId;
  if (!appId && input.receiptRef) {
    const found = await db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.receiptRef, input.receiptRef))
      .limit(1);
    appId = found[0]?.id;
  }
  if (!appId) return flaggedTypes;
  const applicationId = appId;
  const normEmail = normaliseEmail(input.email);
  const domain = normEmail.split("@")[1] || "";

  // 1. Disposable email domain check
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    flaggedTypes.push("disposable_email");
    await db.insert(fraudFlags).values({
      id: newId("frd"),
      applicationId,
      flagType: "disposable_email",
      severity: "medium",
      reason: `Applicant used a known disposable email provider (${domain}).`,
      evidenceJson: { domain, ip: input.ip },
      status: "open",
    });
  }

  // 2. Bot-like submission timing (< 2.5 seconds from form open to submit)
  if (input.formStartedAtMs && Date.now() - input.formStartedAtMs < 2500) {
    flaggedTypes.push("bot_timing");
    await db.insert(fraudFlags).values({
      id: newId("frd"),
      applicationId,
      flagType: "bot_timing",
      severity: "high",
      reason: `Form submitted unusually fast (${Date.now() - input.formStartedAtMs}ms).`,
      evidenceJson: { elapsedMs: Date.now() - input.formStartedAtMs, ip: input.ip },
      status: "open",
    });
    emitSecurityEvent({
      type: "bot_activity",
      severity: "medium",
      ip: input.ip,
      path: "/api/v1/applications",
      method: "POST",
      matchedRule: "bot_fast_submit",
      payloadExcerpt: `elapsedMs=${Date.now() - input.formStartedAtMs}`,
    });
  }

  // 3. Impossible / synthetic data check (e.g. phone digits all identical or repeated char name)
  const digits = input.phone.replace(/\D/g, "");
  if (digits.length >= 7 && /^(\d)\1+$/.test(digits)) {
    flaggedTypes.push("impossible_data");
    await db.insert(fraudFlags).values({
      id: newId("frd"),
      applicationId,
      flagType: "impossible_data",
      severity: "low",
      reason: "Phone number consists of a single repeated digit.",
      evidenceJson: { ip: input.ip },
      status: "open",
    });
  }

  // 4. Rapid mass submissions from same email across postings within 15 minutes
  const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000);
  const recentApps = await db
    .select({ id: applications.id, contactSnapshot: applications.contactSnapshot })
    .from(applications)
    .where(and(gte(applications.createdAt, fifteenMinAgo), isNull(applications.deletedAt)));

  const sameEmailCount = recentApps.filter(
    (a) => normaliseEmail(a.contactSnapshot?.email || "") === normEmail
  ).length;
  if (sameEmailCount >= 4) {
    flaggedTypes.push("mass_submission");
    await db.insert(fraudFlags).values({
      id: newId("frd"),
      applicationId,
      flagType: "mass_submission",
      severity: "high",
      reason: `${sameEmailCount} submissions from the same email within 15 minutes.`,
      evidenceJson: { count15m: sameEmailCount, ip: input.ip },
      status: "open",
    });
    emitSecurityEvent({
      type: "bot_activity",
      severity: "high",
      ip: input.ip,
      path: "/api/v1/applications",
      method: "POST",
      matchedRule: "mass_submission_burst",
      payloadExcerpt: `count15m=${sameEmailCount}`,
    });
  }

  // 5. Duplicate identity across different emails (same phone + fullName in recent records)
  const cleanName = input.fullName.trim().toLowerCase();
  const dupIdentity = recentApps.find(
    (a) =>
      a.id !== applicationId &&
      a.contactSnapshot?.phone?.replace(/\D/g, "") === digits &&
      digits.length >= 9 &&
      normaliseEmail(a.contactSnapshot?.email || "") !== normEmail &&
      (a.contactSnapshot?.fullName || "").trim().toLowerCase() === cleanName
  );
  if (dupIdentity) {
    flaggedTypes.push("duplicate_identity");
    await db.insert(fraudFlags).values({
      id: newId("frd"),
      applicationId,
      flagType: "duplicate_identity",
      severity: "medium",
      reason: "Same applicant name and phone submitted under a different email address.",
      evidenceJson: { relatedApplicationId: dupIdentity.id, ip: input.ip },
      status: "open",
    });
  }

  return flaggedTypes;
}
