import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { DocumentValidationError } from "@/lib/documents";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  commitExtractedCatalogueProfile,
  extractCatalogueProfileFromPdf,
  extractedProfileSchema,
  MAX_JD_PDF_BYTES,
} from "@/services/catalogue-pdf-service";
import { emitSecurityEvent } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const commitSchema = z
  .object({
    profile: extractedProfileSchema,
    sourceFilename: z.string().max(140).optional(),
    createDraftRequisition: z.boolean().default(true),
    headcountTarget: z.number().int().min(1).max(200).default(1),
  })
  .strict();

/**
 * POST: Upload a Job Description PDF (max 4 MB), validate inside sandbox, and extract structured
 * role profile fields via deterministic parser + gpt-6.1-terra for human review before saving.
 */
export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"] },
      "catalogue:upload_pdf:parse"
    );

    const rl = checkRateLimit(`catalogue_pdf:${session.userId}`, 15, 10 * 60_000, {
      ip,
      userId: session.userId,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many PDF uploads. Please wait a few minutes." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const contentLength = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_JD_PDF_BYTES + 256 * 1024) {
      return jsonOk({ error: { code: "FILE_TOO_LARGE", message: "JD PDF exceeds the 4 MB limit." } }, 413);
    }

    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("multipart/form-data")) {
      return jsonOk({ error: { code: "UNSUPPORTED_CONTENT_TYPE", message: "Expected multipart/form-data." } }, 415);
    }

    const formData = await req.formData();
    const files = formData.getAll("file");
    if (files.length !== 1 || !(files[0] instanceof File)) {
      return jsonOk({ error: { code: "MISSING_FILE", message: "Please select a single PDF job description." } }, 400);
    }
    const file = files[0];
    if (file.size > MAX_JD_PDF_BYTES) {
      return jsonOk({ error: { code: "FILE_TOO_LARGE", message: "JD PDF exceeds the 4 MB limit." } }, 413);
    }

    // Stream with strict byte cap
    const reader = file.stream().getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (received > MAX_JD_PDF_BYTES) {
          await reader.cancel();
          return jsonOk({ error: { code: "FILE_TOO_LARGE", message: "JD PDF exceeds the 4 MB limit." } }, 413);
        }
        chunks.push(value);
      }
    }
    const buffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));

    const extracted = await extractCatalogueProfileFromPdf({
      buffer,
      filename: file.name,
      actor: session,
    });
    return jsonOk(extracted, 200);
  } catch (err) {
    if (err instanceof DocumentValidationError && err.suspicious) {
      emitSecurityEvent({
        type: err.code.includes("MALWARE") ? "malware_detected" : "suspicious_pdf",
        severity: err.code.includes("MALWARE") ? "critical" : "high",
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

/**
 * PUT: Commit a reviewed/edited JD profile to the Catalogue (never auto-published),
 * optionally creating a Draft Requisition + AI Screening Rubric automatically.
 */
export async function PUT(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"] },
      "catalogue:upload_pdf:commit"
    );
    const parsed = await parseStrictJson(req, commitSchema, {
      skipInjectionScanFields: ["profile"],
    });
    const result = await commitExtractedCatalogueProfile({
      profile: parsed.profile,
      sourceFilename: parsed.sourceFilename,
      createDraftRequisition: parsed.createDraftRequisition,
      headcountTarget: parsed.headcountTarget,
      actor: session,
    });
    return jsonOk(result, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}
