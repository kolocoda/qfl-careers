import path from "path";

export function getAppOrigin(): string {
  const raw = process.env.APP_ORIGIN || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function getCorporateSiteUrl(): string | null {
  const raw = process.env.CORPORATE_SITE_URL;
  if (!raw || !raw.trim()) return null;
  return raw.trim().replace(/\/+$/, "");
}

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL || "pglite://./.local-data/pglite";
}

export function isPostgresUrl(url: string): boolean {
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

export function getLocalStorageRoot(): string {
  const rel = process.env.LOCAL_STORAGE_DIR || "./.local-data/private-storage";
  return path.resolve(process.cwd(), rel);
}

export function getMailSinkRoot(): string {
  return path.resolve(process.cwd(), "./.local-data/mail-sink");
}

export function getInternalWorkerSecret(): string {
  const secret = process.env.INTERNAL_WORKER_SECRET?.trim();
  if (secret) return secret;
  if (getAppEnv() === "production" || getAppEnv() === "preview") {
    throw new Error("INTERNAL_WORKER_SECRET must be set in production and preview environments.");
  }
  return "qfl-local-worker-secret-change-in-prod";
}

export function getEmailWebhookSecret(): string {
  const secret = process.env.EMAIL_WEBHOOK_SECRET?.trim();
  if (secret) return secret;
  if (getAppEnv() === "production" || getAppEnv() === "preview") {
    throw new Error("EMAIL_WEBHOOK_SECRET must be set in production and preview environments.");
  }
  return "qfl-local-webhook-secret-change-in-prod";
}

export function isAutoRunWorkerEnabled(): boolean {
  return process.env.AUTO_RUN_WORKER !== "false";
}

export function getAppEnv(): "development" | "preview" | "production" {
  const val = process.env.APP_ENV || process.env.NODE_ENV || "development";
  if (val === "production" || val === "preview") return val;
  return "development";
}

export function getEmailFrom(): string {
  return process.env.EMAIL_FROM || "Quantum Forge Labs Careers <careers@quantumforgelabs.com>";
}

export function getSecurityAlertFrom(): string {
  return process.env.SECURITY_ALERT_FROM?.trim() || getEmailFrom();
}

export function getSecurityAlertFallbackEmail(): string | null {
  const raw = process.env.SECURITY_ALERT_FALLBACK_EMAIL?.trim();
  return raw && raw.includes("@") ? raw.toLowerCase() : null;
}

export function isSecurityEmailDryRun(): boolean {
  return process.env.SECURITY_EMAIL_DRY_RUN === "true";
}

export function isAegisKillSwitchEnvOn(): boolean {
  return process.env.AEGIS_AI_RESPONDER_KILL_SWITCH === "true";
}

export function getDefaultAegisAutonomyMode(): "off" | "suggest_only" | "auto_low_risk" | "auto_low_and_medium" {
  const raw = (process.env.AEGIS_AI_AUTONOMY_DEFAULT || "auto_low_risk").trim();
  if (raw === "off" || raw === "suggest_only" || raw === "auto_low_risk" || raw === "auto_low_and_medium") {
    return raw;
  }
  return "auto_low_risk";
}

export function getEmailReplyTo(): string {
  return process.env.EMAIL_REPLY_TO || "careers-support@quantumforgelabs.com";
}

export function isEmailTestSinkOnly(): boolean {
  if (process.env.EMAIL_TEST_SINK_ONLY === "true") return true;
  if (getAppEnv() === "preview") return true;
  return !process.env.RESEND_API_KEY;
}

export function getOpenAiApiKey(): string | null {
  const key = process.env.OPENAI_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function getOpenAiBaseUrl(): string {
  return (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
}

export function isAiLimitsEnforced(): boolean {
  return process.env.AI_ENFORCE_LIMITS === "true";
}

export function getAiMaxOutputTokens(): number {
  const n = Number(process.env.AI_MAX_OUTPUT_TOKENS ?? 4096);
  return Number.isFinite(n) && n >= 256 ? Math.min(32768, Math.round(n)) : 4096;
}

export function getAiRateLimitPerMin(): number {
  const n = Number(process.env.AI_RATE_LIMIT_PER_MIN ?? 20);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 20;
}

export function getAiConversationRetentionDays(): number {
  const n = Number(process.env.AI_CONVERSATION_RETENTION_DAYS ?? 180);
  return Number.isFinite(n) && n >= 7 ? Math.round(n) : 180;
}

/**
 * Africa/Lagos (WAT) is fixed UTC+01:00 with no DST.
 */
export function formatWatDateTime(date: Date | string | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d) + " WAT"
  );
}

export function formatWatDate(date: Date | string | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Parses a WAT local datetime string (e.g. "2026-12-20T09:00" or "2026-12-20T09:00:00")
 * into a UTC Date object.
 */
export function parseWatToUtc(watIso: string): Date {
  const trimmed = watIso.trim();
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed)) {
    return new Date(trimmed);
  }
  const normalized = trimmed.length === 16 ? `${trimmed}:00+01:00` : `${trimmed}+01:00`;
  return new Date(normalized);
}
