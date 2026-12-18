export const ALLOWED_PASSKEY_TRANSPORTS = [
  "internal",
  "hybrid",
  "usb",
  "nfc",
  "ble",
  "smart-card",
  "cable",
] as const;

export type AllowedPasskeyTransport = (typeof ALLOWED_PASSKEY_TRANSPORTS)[number];

const TRANSPORT_SET = new Set<string>(ALLOWED_PASSKEY_TRANSPORTS);

export function sanitizePasskeyTransports(raw: unknown): AllowedPasskeyTransport[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<AllowedPasskeyTransport>();
  for (const item of raw) {
    if (typeof item === "string" && TRANSPORT_SET.has(item)) {
      seen.add(item as AllowedPasskeyTransport);
    }
  }
  return Array.from(seen);
}

/**
 * Derives a clean, safe display label for a passkey or active session from User-Agent.
 */
export function describeDeviceFromUserAgent(ua: string | null | undefined, fallback = "Security Passkey"): string {
  if (!ua || !ua.trim()) return fallback;
  const s = ua;

  let browser = "Browser";
  if (/Edg\//i.test(s)) browser = "Microsoft Edge";
  else if (/OPR\/|Opera/i.test(s)) browser = "Opera";
  else if (/Firefox\//i.test(s)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//i.test(s) && !/Edg\//i.test(s)) browser = "Google Chrome";
  else if (/Safari\//i.test(s) && !/Chrome\/|CriOS\//i.test(s)) browser = "Safari";

  let os = "";
  if (/iPhone|iPad|iPod/i.test(s)) os = "iOS";
  else if (/Android/i.test(s)) os = "Android";
  else if (/Mac OS X|Macintosh/i.test(s)) os = "macOS";
  else if (/Windows NT/i.test(s)) os = "Windows";
  else if (/Linux/i.test(s)) os = "Linux";

  if (browser !== "Browser" && os) return `${browser} on ${os}`;
  if (os) return `${os} Device`;
  if (browser !== "Browser") return browser;
  return fallback;
}
