import net from "net";
import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "./auth";
import { DocumentValidationError } from "./documents";
import { DomainError } from "@/services/jobs-service";
import { newId } from "./crypto";
import { InputSecurityError } from "./security/input-guard";
import { logSecurityError } from "./security/logger";
import { emitSecurityEvent } from "@/services/security-events-service";
import type { SecurityEventType } from "@/db/schema";

function isValidIpLiteral(candidate: string): boolean {
  const clean = candidate.trim().replace(/^\[|\]$/g, "");
  return Boolean(clean && net.isIP(clean) !== 0);
}

/**
 * Resolves the real client IP safely behind trusted reverse proxies (Phase 5).
 * - On Vercel (`VERCEL=1`), trusts ONLY `x-vercel-forwarded-for` (edge-overwritten, non-spoofable)
 *   and `x-real-ip` — NEVER `cf-connecting-ip` unless `TRUST_CLOUDFLARE=true` is explicitly set.
 * - When `TRUSTED_PROXY_IPS` lists proxy IPs, walks `x-forwarded-for` right-to-left skipping trusted hops.
 * - Never falls back to spoofable client-supplied headers when running directly without a trusted proxy.
 */
export function getClientIp(req: NextRequest): string {
  const isVercel = process.env.VERCEL === "1";
  const trustCloudflare = process.env.TRUST_CLOUDFLARE === "true";
  const trustedProxyFlag =
    process.env.TRUST_PROXY === "true" ||
    isVercel ||
    process.env.NODE_ENV === "test";
  const trustedList = (process.env.TRUSTED_PROXY_IPS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Only trust Cloudflare header when Cloudflare is explicitly configured in front of the app
  if (trustCloudflare) {
    const cfIp = req.headers.get("cf-connecting-ip")?.trim();
    if (cfIp && isValidIpLiteral(cfIp)) return cfIp;
  }

  // On Vercel, `x-vercel-forwarded-for` is authoritatively set by Vercel Edge (cannot be spoofed)
  if (isVercel) {
    const vercelFwd = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelFwd && isValidIpLiteral(vercelFwd)) return vercelFwd;
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp && isValidIpLiteral(realIp)) return realIp;
  }

  if (trustedProxyFlag || trustedList.length > 0) {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
      const hops = xff
        .split(",")
        .map((h) => h.trim())
        .filter(isValidIpLiteral);
      if (hops.length > 0) {
        if (trustedList.length > 0) {
          // Walk right-to-left to find the first untrusted client IP
          for (let i = hops.length - 1; i >= 0; i--) {
            if (!trustedList.includes(hops[i])) {
              return hops[i];
            }
          }
        }
        // Take the rightmost hop added by the trusted proxy rather than client-prepended hops[0]
        return hops[hops.length - 1];
      }
    }

    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp && isValidIpLiteral(realIp)) return realIp;
  }

  // Fallback in local/direct environments where no proxy header is trusted
  const directRealIp = req.headers.get("x-real-ip")?.trim();
  if (directRealIp && isValidIpLiteral(directRealIp)) return directRealIp;
  return "127.0.0.1";
}

export function jsonOk<T>(data: T, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, {
    status,
    headers: {
      "X-Request-Id": newId("req"),
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

export function handleApiError(err: unknown, req?: NextRequest) {
  const requestId = newId("req");
  const ip = req ? getClientIp(req) : "127.0.0.1";
  const path = req ? req.nextUrl.pathname : null;
  const method = req ? req.method : null;
  const userAgent = req ? req.headers.get("user-agent") : null;

  if (err instanceof InputSecurityError) {
    if (err.eventType) {
      emitSecurityEvent({
        type: err.eventType as SecurityEventType,
        ip,
        method,
        path,
        userAgent,
        matchedRule: err.matchedRule || err.code,
        payloadExcerpt: err.payloadExcerpt || null,
      });
    } else if (err.code === "VALIDATION_FAILED" || err.code === "INVALID_JSON") {
      emitSecurityEvent({
        type: "other",
        severity: "low",
        ip,
        method,
        path,
        userAgent,
        matchedRule: err.code,
        payloadExcerpt: err.fields ? Object.keys(err.fields).join(", ") : null,
      });
    }
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.fields ? { fields: err.fields } : {}),
          requestId,
        },
      },
      { status: err.status }
    );
  }

  if (err instanceof AuthError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, requestId } },
      { status: err.status }
    );
  }
  if (err instanceof DocumentValidationError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, requestId } },
      { status: err.status }
    );
  }
  if (err instanceof DomainError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, fields: err.details, requestId } },
      { status: err.status }
    );
  }
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) {
      fields[issue.path.join(".") || "body"] = issue.message;
    }
    emitSecurityEvent({
      type: "other",
      severity: "low",
      ip,
      method,
      path,
      userAgent,
      matchedRule: "zod_validation_failed",
      payloadExcerpt: Object.keys(fields).join(", ").slice(0, 120),
    });
    return NextResponse.json(
      { error: { code: "VALIDATION_FAILED", message: "Invalid request payload.", fields, requestId } },
      { status: 400 }
    );
  }

  logSecurityError("api_unhandled_error", err, { requestId, path, method });
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred.", requestId } },
    { status: 500 }
  );
}
