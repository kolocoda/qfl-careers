import { NextRequest } from "next/server";
import { handleEmailWebhook } from "@/lib/email";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { emitSecurityEvent, isIpBlocked } from "@/services/security-events-service";

export const runtime = "nodejs";

const MAX_WEBHOOK_BYTES = 64 * 1024;

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    if ((await isIpBlocked(ip)).blocked) {
      return jsonOk({ error: { code: "IP_BLOCKED", message: "Access blocked." } }, 403);
    }
    const rl = checkRateLimit(`webhook_email:${ip}`, 120, 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk({ error: { code: "RATE_LIMITED", message: "Too many webhook requests." } }, 429, {
        "Retry-After": String(rl.retryAfterSeconds),
      });
    }

    const declaredLen = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_WEBHOOK_BYTES) {
      return jsonOk({ error: { code: "PAYLOAD_TOO_LARGE", message: "Webhook payload too large." } }, 413);
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BYTES) {
      return jsonOk({ error: { code: "PAYLOAD_TOO_LARGE", message: "Webhook payload too large." } }, 413);
    }

    const signature = req.headers.get("x-qfl-webhook-signature") || req.headers.get("svix-signature");

    try {
      const result = await handleEmailWebhook(rawBody, signature);
      return jsonOk(result, 200);
    } catch (e) {
      if (e instanceof Error && e.message === "INVALID_WEBHOOK_SIGNATURE") {
        emitSecurityEvent({
          type: "invalid_token",
          severity: "high",
          ip,
          method: "POST",
          path: req.nextUrl.pathname,
          userAgent: ua,
          matchedRule: "invalid_email_webhook_hmac",
        });
        return jsonOk({ error: { code: "INVALID_SIGNATURE", message: "Invalid webhook signature." } }, 401);
      }
      throw e;
    }
  } catch (err) {
    return handleApiError(err, req);
  }
}

