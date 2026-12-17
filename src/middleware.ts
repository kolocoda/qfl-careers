import { NextRequest, NextResponse } from "next/server";
import { inspectHttpRequestSurface } from "@/lib/security/inspector";

function buildSecurityHeaders(isHttps: boolean): Record<string, string> {
  const cspDirectives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self' blob:",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (isHttps) {
    cspDirectives.push("upgrade-insecure-requests");
  }

  const headers: Record<string, string> = {
    "Content-Security-Policy": cspDirectives.join("; "),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (isHttps) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload";
  }
  return headers;
}

function getAllowedCorsOrigins(req: NextRequest): Set<string> {
  const allowed = new Set<string>();
  const appOrigin = (process.env.APP_ORIGIN || "http://localhost:3000").replace(/\/+$/, "");
  allowed.add(appOrigin);
  allowed.add(`${req.nextUrl.protocol}//${req.nextUrl.host}`);
  const extra = (process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  for (const o of extra) allowed.add(o);
  return allowed;
}

function resolveEdgeClientIp(req: NextRequest): string {
  const trustProxy =
    process.env.TRUST_PROXY === "true" ||
    process.env.VERCEL === "1" ||
    Boolean(process.env.TRUSTED_PROXY_IPS?.trim());
  if (trustProxy) {
    const cf = req.headers.get("cf-connecting-ip")?.trim();
    if (cf) return cf;
    const xff = req.headers.get("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim();
  }
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isHttps =
    req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const secHeaders = buildSecurityHeaders(isHttps);

  // Strict CORS handling for API routes
  if (pathname.startsWith("/api/")) {
    const origin = req.headers.get("origin");
    const allowedOrigins = getAllowedCorsOrigins(req);

    if (req.method === "OPTIONS") {
      if (origin && !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
        return new NextResponse(null, { status: 403, headers: secHeaders });
      }
      const preflight = new NextResponse(null, { status: 204, headers: secHeaders });
      if (origin) {
        preflight.headers.set("Access-Control-Allow-Origin", origin);
        preflight.headers.set("Access-Control-Allow-Credentials", "true");
        preflight.headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS");
        preflight.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-CSRF-Token, X-Attempt-Token");
        preflight.headers.set("Vary", "Origin");
      }
      return preflight;
    }

    if (origin && !allowedOrigins.has(origin.replace(/\/+$/, ""))) {
      return NextResponse.json(
        { error: { code: "CORS_DENIED", message: "Origin not permitted." } },
        { status: 403, headers: secHeaders }
      );
    }
  }

  // Secondary request inspection (honeypots, scanner UAs, URL/query SQLi/XSS/traversal/CMDi/SSRF)
  if (!pathname.startsWith("/api/v1/internal/security-ingest")) {
    const hit = inspectHttpRequestSurface({
      pathname,
      search,
      userAgent: req.headers.get("user-agent"),
      referer: req.headers.get("referer"),
    });

    if (hit) {
      // Asynchronously report Edge detection into AEGIS security_events without blocking response
      const ingestSecret =
        process.env.INTERNAL_WORKER_SECRET?.trim() || "qfl-local-worker-secret-change-in-prod";
      const ingestUrl = new URL("/api/v1/internal/security-ingest", req.url);
      const clientIp = resolveEdgeClientIp(req);

      void fetch(ingestUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ingestSecret}`,
        },
        body: JSON.stringify({
          type: hit.eventType,
          severity: hit.severity,
          ip: clientIp,
          method: req.method,
          path: pathname,
          userAgent: req.headers.get("user-agent"),
          matchedRule: hit.ruleId,
          payloadExcerpt: hit.excerpt,
          immediateBlock: hit.eventType === "honeypot_triggered",
        }),
      }).catch(() => {});

      return NextResponse.json(
        { error: { code: "REQUEST_BLOCKED", message: "Request rejected by security policy." } },
        { status: hit.eventType === "honeypot_triggered" ? 404 : 403, headers: secHeaders }
      );
    }
  }

  const res = NextResponse.next();
  for (const [k, v] of Object.entries(secHeaders)) {
    res.headers.set(k, v);
  }

  if (pathname.startsWith("/api/")) {
    const origin = req.headers.get("origin");
    if (origin && getAllowedCorsOrigins(req).has(origin.replace(/\/+$/, ""))) {
      res.headers.set("Access-Control-Allow-Origin", origin);
      res.headers.set("Access-Control-Allow-Credentials", "true");
      res.headers.set("Vary", "Origin");
    }
  }

  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.png|brand/|images/).*)",
  ],
};
