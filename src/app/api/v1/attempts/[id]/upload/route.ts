import { NextRequest } from "next/server";
import { uploadAttemptDocument } from "@/services/intake-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`upload:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many upload requests. Please wait." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const { id: attemptId } = await context.params;
    const attemptToken = req.headers.get("x-attempt-token") || "";
    const formData = await req.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return jsonOk(
        { error: { code: "MISSING_FILE", message: "Please select a PDF or DOCX CV file." } },
        422
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const result = await uploadAttemptDocument({
      attemptId,
      attemptToken,
      buffer,
      filename: file.name,
      declaredMime: file.type,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

