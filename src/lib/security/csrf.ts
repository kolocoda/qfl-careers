import { NextRequest } from "next/server";
import { getAppEnv, getAppOrigin } from "@/lib/env";
import { randomToken, timingSafeEqualStr } from "@/lib/crypto";

export const CSRF_COOKIE_NAME = "qfl_csrf_token";
export const CSRF_HEADER_NAME = "x-csrf-token";

export function generateCsrfToken(): string {
  return randomToken(24);
}

export function buildCsrfCookieOptions() {
  const env = getAppEnv();
  return {
    name: CSRF_COOKIE_NAME,
    httpOnly: false, // readable by same-origin client JS for double-submit header
    sameSite: "lax" as const,
    secure: env === "production" || env === "preview",
    path: "/",
    maxAge: 12 * 60 * 60,
  };
}

/**
 * Validates Origin / Referer and optional double-submit CSRF cookie+header on state-changing requests.
 * Returns { ok: true } or { ok: false, reason }.
 */
export function verifyCsrfProtection(req: NextRequest): { ok: boolean; reason?: string } {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { ok: true };
  }

  const secFetchSite = (req.headers.get("sec-fetch-site") || "").toLowerCase();
  if (secFetchSite === "cross-site") {
    return { ok: false, reason: "cross_site_fetch_metadata" };
  }

  // Non-cookie Bearer token API clients (e.g., internal workers/webhooks without a session cookie)
  // are immune to browser CSRF, but never allow a dummy Bearer header to bypass CSRF when a session cookie is present.
  const authHeader = req.headers.get("authorization") || "";
  const hasSessionCookie = Boolean(req.cookies.get("qfl_staff_session")?.value);
  if (authHeader.startsWith("Bearer ") && !hasSessionCookie) {
    return { ok: true };
  }

  const expectedOrigin = getAppOrigin();
  const requestOrigin = `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  const allowedOrigins = new Set([expectedOrigin, requestOrigin]);
  const extraCors = (process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  for (const o of extraCors) allowedOrigins.add(o);

  const origin = req.headers.get("origin");
  if (origin && !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
    return { ok: false, reason: "origin_mismatch" };
  }

  const referer = req.headers.get("referer");
  if (!origin && referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!allowedOrigins.has(refOrigin)) {
        return { ok: false, reason: "referer_mismatch" };
      }
    } catch {
      return { ok: false, reason: "invalid_referer" };
    }
  }

  // Double-submit token verification when CSRF cookie is present and header is supplied,
  // or strictly required when BOTH Origin and Referer are missing on a cookie-authenticated browser call.
  const csrfCookie = req.cookies.get(CSRF_COOKIE_NAME)?.value;
  const csrfHeader = req.headers.get(CSRF_HEADER_NAME);
  if (csrfCookie && csrfHeader) {
    if (!timingSafeEqualStr(csrfCookie, csrfHeader)) {
      return { ok: false, reason: "csrf_token_mismatch" };
    }
  } else if (csrfCookie && !origin && !referer && secFetchSite === "same-origin") {
    if (!csrfHeader || !timingSafeEqualStr(csrfCookie, csrfHeader)) {
      return { ok: false, reason: "csrf_token_missing" };
    }
  }

  return { ok: true };
}
