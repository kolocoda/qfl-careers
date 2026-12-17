import { NextRequest } from "next/server";
import { z } from "zod";
import { createSubmissionAttempt } from "@/services/intake-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const bodySchema = z.object({
  postingId: z.string().min(1),
  postingVersionId: z.string().min(1),
  honeypot: z.string().max(0).optional(), // accessible anti-abuse honeypot
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`attempts:${ip}`, 40, 60_000);
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many requests. Please try again shortly." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = bodySchema.parse(await req.json());
    const result = await createSubmissionAttempt({
      postingId: parsed.postingId,
      postingVersionId: parsed.postingVersionId,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

