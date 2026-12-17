import { NextRequest } from "next/server";
import { submitApplicationOrInterest } from "@/services/intake-service";
import { submissionSchema } from "@/lib/submission-schema";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { normaliseEmail } from "@/lib/crypto";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const parsed = submissionSchema.parse(await req.json());
    const rl = checkRateLimit(`submit:${ip}:${normaliseEmail(parsed.email)}`, 20, 60_000);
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
    return jsonOk(receipt, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
