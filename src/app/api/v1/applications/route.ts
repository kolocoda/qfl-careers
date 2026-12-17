import { NextRequest } from "next/server";
import { submitApplicationOrInterest } from "@/services/intake-service";
import { submissionSchema } from "@/lib/submission-schema";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { normaliseEmail } from "@/lib/crypto";
import { parseStrictJson } from "@/lib/security/input-guard";
import { evaluateApplicationFraud, verifyTurnstileIfConfigured } from "@/lib/security/bot-protection";
import { emitSecurityEvent, isIpBlocked } from "@/services/security-events-service";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const block = await isIpBlocked(ip);
    if (block.blocked) {
      return jsonOk(
        { error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } },
        403
      );
    }

    const parsed = await parseStrictJson(req, submissionSchema, {
      skipInjectionScanFields: ["shortNote", "coverLetter", "answers"],
    });

    // Honeypot check (bots fill hidden `website` field)
    if (parsed.website && parsed.website.trim().length > 0) {
      emitSecurityEvent({
        type: "honeypot_triggered",
        severity: "high",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "application_form_honeypot",
        payloadExcerpt: parsed.website.slice(0, 120),
      });
      return jsonOk({ error: { code: "VALIDATION_FAILED", message: "Invalid request payload." } }, 400);
    }

    const turnstile = await verifyTurnstileIfConfigured(parsed.turnstileToken, ip);
    if (!turnstile.ok) {
      emitSecurityEvent({
        type: "bot_activity",
        severity: "medium",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "turnstile_failed",
      });
      return jsonOk(
        { error: { code: "BOT_CHECK_FAILED", message: turnstile.reason || "Verification failed." } },
        403
      );
    }

    const rl = checkRateLimit(`submit:${ip}:${normaliseEmail(parsed.email)}`, 15, 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many submissions. Please wait a moment." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const receipt = await submitApplicationOrInterest({
      ...parsed,
      expectedIntakeType: "application",
    });

    // Non-blocking fraud evaluation for AEGIS Fraud Detections tab
    if (receipt?.reference) {
      void evaluateApplicationFraud({
        receiptRef: receipt.reference,
        email: parsed.email,
        fullName: parsed.fullName,
        phone: parsed.phone,
        ip,
        formStartedAtMs: parsed.formStartedAtMs,
      }).catch(() => {});
    }

    return jsonOk(receipt, 200);
  } catch (err) {
    return handleApiError(err, req);
  }
}
