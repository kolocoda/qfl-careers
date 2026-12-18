import { NextRequest } from "next/server";
import { uploadAttemptDocument } from "@/services/intake-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { DocumentValidationError, MAX_CV_BYTES } from "@/lib/documents";
import { emitSecurityEvent, isIpBlocked } from "@/services/security-events-service";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    if ((await isIpBlocked(ip)).blocked) {
      return jsonOk(
        { error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } },
        403
      );
    }
    const rl = checkRateLimit(`upload:${ip}`, 20, 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many upload requests. Please wait." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    // Early abort oversized uploads before buffering multipart payload into memory
    const contentLength = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_CV_BYTES + 256 * 1024) {
      emitSecurityEvent({
        type: "malicious_upload",
        severity: "low",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "upload_size_exceeded",
        payloadExcerpt: `Content-Length ${contentLength} > ${MAX_CV_BYTES}`,
      });
      return jsonOk(
        { error: { code: "FILE_TOO_LARGE", message: "CV file exceeds the 5 MB limit." } },
        413
      );
    }

    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return jsonOk(
        { error: { code: "UNSUPPORTED_CONTENT_TYPE", message: "Upload must be multipart/form-data." } },
        415
      );
    }

    const { id: attemptId } = await context.params;
    const attemptToken = req.headers.get("x-attempt-token") || "";
    const formData = await req.formData();

    // Enforce strictly one file per field
    const files = formData.getAll("file");
    if (files.length > 1) {
      emitSecurityEvent({
        type: "malicious_upload",
        severity: "medium",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: "multiple_files_in_single_field",
        payloadExcerpt: `files=${files.length}`,
      });
      return jsonOk(
        { error: { code: "TOO_MANY_FILES", message: "Upload only one PDF file per application." } },
        400
      );
    }

    const file = files[0];
    if (!(file instanceof File)) {
      return jsonOk(
        { error: { code: "MISSING_FILE", message: "Please select a PDF CV file." } },
        422
      );
    }

    // Early size check on File metadata before reading bytes
    if (file.size > MAX_CV_BYTES) {
      return jsonOk(
        { error: { code: "FILE_TOO_LARGE", message: "CV file exceeds the 5 MB limit." } },
        413
      );
    }

    // Streaming read with strict byte cap to defeat chunked-transfer oversized payloads
    const reader = file.stream().getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (received > MAX_CV_BYTES) {
          await reader.cancel();
          return jsonOk(
            { error: { code: "FILE_TOO_LARGE", message: "CV file exceeds the 5 MB limit." } },
            413
          );
        }
        chunks.push(value);
      }
    }
    const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));

    const result = await uploadAttemptDocument({
      attemptId,
      attemptToken,
      buffer,
      filename: file.name,
      declaredMime: file.type,
      clientIp: ip,
    });
    return jsonOk(result, 200);
  } catch (err) {
    if (err instanceof DocumentValidationError && err.suspicious) {
      emitSecurityEvent({
        type: err.code.includes("PDF") ? "suspicious_pdf" : "malicious_upload",
        severity: "high",
        ip,
        method: "POST",
        path: req.nextUrl.pathname,
        userAgent: ua,
        matchedRule: err.code,
        payloadExcerpt: err.message,
      });
    }
    return handleApiError(err, req);
  }
}
