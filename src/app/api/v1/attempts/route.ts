import { NextRequest } from "next/server";
import { z } from "zod";
import { createSubmissionAttempt } from "@/services/intake-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseStrictJson } from "@/lib/security/input-guard";
import { emitSecurityEvent, isIpBlocked } from "@/services/security-events-service";

export const runtime = "nodejs";

const bodySchema = z
  .object({
    postingId: z.string().min(1).max(80),
    postingVersionId: z.string().min(1).max(80),
    honeypot: z.string().max(200).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    if ((await isIpBlocked(ip)).blocked) {
      return jsonOk(
        { error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } },
        403
      );
    }
    const rl = checkRateLimit(`attempts:${ip}`, 40, 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many requests. Please try again shortly." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = await parseStrictJson(req, bodySchema);
    if (parsed.honeypot && parsed.honeypot.trim().length > 0) {
      emitSecurityEvent({
        type: "honeypot_triggered",
        severity: "high",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: req.headers.get("user-agent"),
        matchedRule: "attempt_honeypot_filled",
        payloadExcerpt: parsed.honeypot.slice(0, 120),
      });
      return jsonOk({ error: { code: "VALIDATION_FAILED", message: "Invalid request payload." } }, 400);
    }

    const result = await createSubmissionAttempt({
      postingId: parsed.postingId,
      postingVersionId: parsed.postingVersionId,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err, req);
  }
}
