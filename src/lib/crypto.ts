import crypto from "crypto";

export function newId(prefix?: string): string {
  const raw = crypto.randomUUID();
  return prefix ? `${prefix}_${raw.replace(/-/g, "").slice(0, 20)}` : raw;
}

export function randomToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function sha256(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return timingSafeEqualStr(derived, hashHex);
}

const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateReceiptRef(intakeType: "application" | "interest" | "attempt"): string {
  const bytes = crypto.randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += REF_ALPHABET[bytes[i] % REF_ALPHABET.length];
  }
  const tag = intakeType === "interest" ? "EOI" : "APP";
  return `QFL-${tag}-${code.slice(0, 4)}-${code.slice(4)}`;
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function signHmacSha256(secret: string, payload: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function verifyHmacSha256(secret: string, payload: string, signatureHex: string): boolean {
  const expected = signHmacSha256(secret, payload);
  return timingSafeEqualStr(expected, signatureHex);
}

export function stableRequestHash(payload: unknown): string {
  const canonical = JSON.stringify(payload, Object.keys(payload as Record<string, unknown>).sort());
  return sha256(canonical);
}

/**
 * Redacts single-use secret tokens (reference links, privacy verification links, POS invite links)
 * from email log previews so staff inspecting communications cannot hijack active tokens.
 */
export function maskSecretTokensInText(text: string, templateName?: string): string {
  if (templateName === "admin_mfa_code" || templateName === "aegis_stepup_otp") {
    return "[REDACTED_CODE]";
  }
  if (templateName === "staff_invite" || templateName === "staff_reset") {
    return "[REDACTED_TEMPORARY_PASSWORD]";
  }
  return text
    .replace(/(\/reference\/)[A-Za-z0-9_-]{12,}/g, "$1[REDACTED_TOKEN]")
    .replace(/([?&](?:verify|invite)=)[A-Za-z0-9_-]{12,}/g, "$1[REDACTED_TOKEN]");
}
