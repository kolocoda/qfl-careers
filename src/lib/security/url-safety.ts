/**
 * Isomorphic URL, Redirect, JSON-LD, and SSRF Safety Helpers (Phase 1.3).
 * Zero Node-only built-ins so it works cleanly in Server, Edge, and Client bundles.
 * Deny-by-default allowlists preventing Stored XSS (javascript:/data: URIs),
 * Open Redirects, JSON-LD </script> breakout, and IPv4/IPv6 SSRF.
 */

function isIpv4Literal(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    if (p.length > 1 && p.startsWith("0")) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function isIpv6Literal(ip: string): boolean {
  return ip.includes(":") && /^[0-9a-fA-F:.]+$/.test(ip);
}

/**
 * Checks whether an IP address (IPv4 or IPv6) falls inside private, loopback,
 * link-local, cloud metadata, multicast, or unspecified ranges.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (isIpv4Literal(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
    const hexParts = mapped.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIp(ipv4);
      }
    }
    return true;
  }

  if (isIpv4Literal(ip)) {
    const [a, b] = ip.split(".").map((n) => Number(n));
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (isIpv6Literal(ip)) {
    if (ip === "::" || ip === "::1" || /^0*:0*:0*:0*:0*:0*:0*:0*1?$/.test(ip)) return true;
    const firstHextet = parseInt(ip.split(":")[0] || "0", 16);
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique Local
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-Local
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
    return false;
  }

  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
  "ip6-localhost",
  "ip6-loopback",
]);

/**
 * Validates that a user-supplied URL is a safe public HTTP(S) URL (blocks javascript:,
 * data:, vbscript:, file:, credentials in URL, private IPs, and internal domains).
 */
export function isSafePublicHttpsUrl(
  rawUrl: string | null | undefined,
  options?: { allowHttp?: boolean; allowedHostSuffixes?: string[] }
): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 500) return false;
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const allowedProtocols = options?.allowHttp ? ["https:", "http:"] : ["https:"];
  if (!allowedProtocols.includes(parsed.protocol)) return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (BLOCKED_HOSTNAMES.has(host)) return false;
  if (
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host.endsWith(".arpa")
  ) {
    return false;
  }

  // Block decimal/octal/hex obfuscated IP literals like http://2130706433 or http://0x7f000001
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) return false;

  if ((isIpv4Literal(host) || isIpv6Literal(host)) && isPrivateOrReservedIp(host)) {
    return false;
  }

  if (options?.allowedHostSuffixes && options.allowedHostSuffixes.length > 0) {
    const matched = options.allowedHostSuffixes.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
    if (!matched) return false;
  }

  return true;
}

/**
 * Safe URL helper for rendering clickable links in React UI.
 * Returns null if the URL is not a valid https:// (or safe public http://) link.
 */
export function sanitizeExternalHref(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!isSafePublicHttpsUrl(trimmed, { allowHttp: true })) return null;
  return trimmed;
}

/**
 * Validates internal relative redirect / returnTo paths against an allowlist prefix.
 * Blocks open redirects like //evil.com, /\evil.com, https://evil.com, javascript:...
 */
export function sanitizeInternalReturnPath(
  raw: string | null | undefined,
  allowedPrefixes: string[] = ["/jobs", "/pro-admin"],
  fallback = "/jobs"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(trimmed) ||
    trimmed.length > 256
  ) {
    return fallback;
  }
  const matched = allowedPrefixes.some(
    (p) => trimmed === p || trimmed.startsWith(`${p}/`) || trimmed.startsWith(`${p}?`)
  );
  if (!matched) return fallback;
  try {
    const resolved = new URL(trimmed, "https://qfl.invalid");
    if (resolved.origin !== "https://qfl.invalid") return fallback;
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return fallback;
  }
}

/**
 * Serialises an object for safe inline `<script type="application/ld+json">` embedding.
 * Escapes `<`, `>`, `&`, U+2028, and U+2029 so `</script>` breakouts are impossible.
 */
export function safeJsonLdStringify(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Validates that a Vercel Blob storage URL belongs strictly to Vercel's blob storage host.
 */
export function isAllowedBlobStorageUrl(url: string): boolean {
  return isSafePublicHttpsUrl(url, {
    allowHttp: false,
    allowedHostSuffixes: ["blob.vercel-storage.com", "public.blob.vercel-storage.com"],
  });
}
