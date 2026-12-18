import { getAppEnv } from "@/lib/env";

/**
 * Strips control chars (including CR/LF), normalizes whitespace, and truncates attacker-controlled text.
 */
export function sanitizeEmailAttackerField(input: string | null | undefined, maxLen = 200): string {
  if (!input) return "None recorded";
  const cleaned = String(input)
    .normalize("NFC")
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "None recorded";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}… [truncated]` : cleaned;
}

/**
 * Defangs IPv4 / IPv6 addresses so email clients and link scanners never auto-link them.
 * Example: 203.0.113.45 -> 203[.]0[.]113[.]45
 */
export function defangIp(ip: string | null | undefined): string {
  const clean = sanitizeEmailAttackerField(ip, 64);
  if (clean === "None recorded") return clean;
  if (clean.includes(".")) {
    return clean.replace(/\./g, "[.]");
  }
  if (clean.includes(":")) {
    return clean.replace(/:/g, "[:]");
  }
  return clean;
}

/**
 * Defangs URLs and domain-like tokens in untrusted text so mail clients cannot turn them into clickable links.
 */
export function defangUrlsInText(text: string): string {
  return text
    .replace(/https?:\/\//gi, (m) => (m.toLowerCase().startsWith("https") ? "hxxps://" : "hxxp://"))
    .replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, "$1[.]$2[.]$3[.]$4");
}

/**
 * Masks an email address or account identifier for security emails & logs (e.g. a***@quantumforgelabs.com).
 */
export function maskAccountIdentifier(emailOrId: string | null | undefined): string {
  if (!emailOrId || !emailOrId.trim()) return "None / unauthenticated";
  const clean = sanitizeEmailAttackerField(emailOrId, 120);
  const at = clean.indexOf("@");
  if (at > 0) {
    const local = clean.slice(0, at);
    const domain = clean.slice(at + 1);
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`;
  }
  if (clean.length <= 4) return "***";
  return `${clean.slice(0, 2)}***${clean.slice(-2)}`;
}

/**
 * Formats a timestamp in WAT (Africa/Lagos, UTC+01:00) with UTC in brackets.
 * Example: "18 Dec 2026, 14:32 WAT (13:32 UTC)"
 */
export function formatWatWithUtc(date: Date | string | null | undefined): string {
  if (!date) return "Unknown";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "Unknown";
  const wat = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  const utcTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${wat} WAT (${utcTime} UTC)`;
}

export function formatWatTimeOnly(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

/**
 * Environment label used in security email banners and subjects so staging noise is never confused with prod.
 */
export function getSecurityEnvironmentLabel(): "PRODUCTION" | "STAGING" | "DEVELOPMENT" {
  const env = getAppEnv();
  if (env === "production") return "PRODUCTION";
  if (env === "preview") return "STAGING";
  return "DEVELOPMENT";
}

/**
 * Strictly strips any CR/LF or non-printable characters from email headers/subjects.
 */
export function stripHeaderInjection(value: string, maxLen = 180): string {
  return value.replace(/[\r\n\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}
