/**
 * Centralised redacting security logger (Phase 4).
 * Strips passwords, tokens, OTPs, session IDs, API keys, CV text, and raw PII before writing to stderr/stdout.
 */

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|otp|code|authorization|cookie|api[-_]?key|session[-_]?id|cv[-_]?text|extracted[-_]?text|private[-_]?key|hash/i;

const SECRET_VALUE_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._\-]{12,}/gi, "Bearer [REDACTED]"],
  [/sk-[A-Za-z0-9_\-]{16,}/g, "[REDACTED_OPENAI_KEY]"],
  [/re_[A-Za-z0-9_\-]{16,}/g, "[REDACTED_RESEND_KEY]"],
  [/vercel_blob_rw_[A-Za-z0-9_\-]{12,}/g, "[REDACTED_BLOB_TOKEN]"],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]"],
];

export function redactString(input: string, maxLen = 400): string {
  let out = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
  for (const [re, replacement] of SECRET_VALUE_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out.length > maxLen ? `${out.slice(0, maxLen)}…` : out;
}

export function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[DEPTH_LIMIT]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => redactObject(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactObject(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function logSecurityInfo(event: string, meta?: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "test") return;
  const payload = {
    ts: new Date().toISOString(),
    level: "info",
    event,
    ...(meta ? (redactObject(meta) as Record<string, unknown>) : {}),
  };
  console.info(JSON.stringify(payload));
}

export function logSecurityWarn(event: string, meta?: Record<string, unknown>): void {
  if (process.env.NODE_ENV === "test") return;
  const payload = {
    ts: new Date().toISOString(),
    level: "warn",
    event,
    ...(meta ? (redactObject(meta) as Record<string, unknown>) : {}),
  };
  console.warn(JSON.stringify(payload));
}

export function logSecurityError(event: string, err?: unknown, meta?: Record<string, unknown>): void {
  const errMsg = err instanceof Error ? redactString(err.message) : err ? redactString(String(err)) : undefined;
  const payload = {
    ts: new Date().toISOString(),
    level: "error",
    event,
    ...(errMsg ? { error: errMsg } : {}),
    ...(meta ? (redactObject(meta) as Record<string, unknown>) : {}),
  };
  console.error(JSON.stringify(payload));
}
