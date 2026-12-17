/**
 * Request & Payload Inspection Engine (Phase 1.2 — Secondary Detection Layer).
 *
 * IMPORTANT: Parameterised queries and context-aware output encoding are the PRIMARY defences.
 * This inspector provides real-time attack detection, request blocking, and AEGIS telemetry,
 * tuned carefully to avoid false positives on legitimate recruitment text (e.g. "O'Brien",
 * CVs mentioning "SQL", "JavaScript", "Select", etc.).
 */

import type { SecurityEventType, SecuritySeverity } from "@/db/schema";

export interface InspectionMatch {
  eventType: SecurityEventType;
  severity: SecuritySeverity;
  ruleId: string;
  excerpt: string;
}

interface DetectionRule {
  id: string;
  eventType: SecurityEventType;
  severity: SecuritySeverity;
  pattern: RegExp;
}

const DETECTION_RULES: DetectionRule[] = [
  // SQL Injection — high-precision syntax signatures (does NOT trigger on "O'Brien" or prose mentioning "select")
  {
    id: "sqli_union_select",
    eventType: "sql_injection",
    severity: "high",
    pattern: /\bunion\s+(?:all\s+)?select\b/i,
  },
  {
    id: "sqli_boolean_tautology",
    eventType: "sql_injection",
    severity: "high",
    pattern: /(?:'|")\s*(?:or|and)\s+(?:(?:'|")?\d+(?:'|")?\s*=\s*(?:'|")?\d+|true\b|1\s*=\s*1)/i,
  },
  {
    id: "sqli_stacked_ddl_dml",
    eventType: "sql_injection",
    severity: "critical",
    pattern: /;\s*(?:drop\s+table|delete\s+from|truncate\s+table|alter\s+table|insert\s+into|update\s+\w+\s+set|pg_sleep\s*\()/i,
  },
  {
    id: "sqli_time_blind",
    eventType: "sql_injection",
    severity: "high",
    pattern: /\b(?:pg_sleep|sleep|benchmark|waitfor\s+delay)\s*\(\s*\d+/i,
  },
  {
    id: "sqli_comment_quote",
    eventType: "sql_injection",
    severity: "medium",
    pattern: /'\s*(?:--|#|\/\*)\s*(?:$|[\r\n]|\s*select|\s*union)/i,
  },
  {
    id: "sqli_information_schema",
    eventType: "sql_injection",
    severity: "high",
    pattern: /\binformation_schema\.(?:tables|columns)\b/i,
  },

  // XSS Payloads
  {
    id: "xss_script_tag",
    eventType: "xss_payload",
    severity: "high",
    pattern: /<\s*\/?\s*script\b[^>]*>/i,
  },
  {
    id: "xss_event_handler",
    eventType: "xss_payload",
    severity: "high",
    pattern: /<\s*(?:img|svg|iframe|body|details|object|embed|video|audio|a|input)\b[^>]*\bon(?:error|load|click|mouseover|focus|toggle)\s*=/i,
  },
  {
    id: "xss_javascript_uri",
    eventType: "xss_payload",
    severity: "high",
    pattern: /\b(?:javascript|vbscript)\s*:/i,
  },
  {
    id: "xss_data_html_uri",
    eventType: "xss_payload",
    severity: "high",
    pattern: /\bdata\s*:\s*text\/html\b/i,
  },

  // OS Command Injection (checked before path traversal so `; cat /etc/passwd` classifies as critical CMDi)
  {
    id: "cmdi_shell_chain",
    eventType: "command_injection",
    severity: "critical",
    pattern: /(?:[;&|]\s*(?:cat|ls|whoami|id|uname|curl|wget|nc|bash|sh|python3?|perl|powershell)\b|\$\(\s*(?:cat|whoami|id|curl|wget|sh|bash)\b|`\s*(?:cat|whoami|id|curl|wget)\b)/i,
  },

  // Path Traversal
  {
    id: "path_traversal_dotdot",
    eventType: "path_traversal",
    severity: "high",
    pattern: /(?:\.\.[\/\\]){2,}|\.\.[\/\\](?:etc\/passwd|etc\/shadow|windows\/win\.ini|proc\/self|\.env)/i,
  },
  {
    id: "path_traversal_sensitive_file",
    eventType: "path_traversal",
    severity: "high",
    pattern: /(?:\/etc\/passwd|\/etc\/shadow|\/proc\/self\/environ|c:\\windows\\system32)/i,
  },

  // SSRF Probes (cloud metadata & internal protocols)
  {
    id: "ssrf_cloud_metadata",
    eventType: "ssrf_probe",
    severity: "critical",
    pattern: /https?:\/\/(?:169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200|\[::1\]|127\.0\.0\.1(?::\d+)?\/(?:admin|internal|api|latest\/meta-data))/i,
  },
  {
    id: "ssrf_non_http_scheme",
    eventType: "ssrf_probe",
    severity: "high",
    pattern: /\b(?:gopher|dict|file|ldap):\/\//i,
  },
];

const SCANNER_UA_PATTERNS: Array<{ id: string; pattern: RegExp }> = [
  { id: "scanner_sqlmap", pattern: /sqlmap/i },
  { id: "scanner_nikto", pattern: /nikto/i },
  { id: "scanner_acunetix", pattern: /acunetix|netsparker|invicti/i },
  { id: "scanner_wpscan", pattern: /wpscan|nuclei|masscan|zgrab|dirbuster|gobuster|ffuf|feroxbuster/i },
  { id: "scanner_burp_nessus", pattern: /nessus|openvas|qualys|w3af|havij/i },
];

const HONEYPOT_PATH_PATTERNS: RegExp[] = [
  /^\/wp-admin(?:\/|$)/i,
  /^\/wp-login\.php$/i,
  /^\/\.env(?:\.|$)/i,
  /^\/\.git(?:\/|$)/i,
  /^\/phpmyadmin(?:\/|$)/i,
  /^\/xmlrpc\.php$/i,
  /^\/actuator(?:\/|$)/i,
  /^\/cgi-bin(?:\/|$)/i,
  /^\/admin\.php$/i,
];

let dynamicAllowlistPatterns: string[] = [];

export function setInspectorFalsePositiveAllowlist(patterns: string[]): void {
  dynamicAllowlistPatterns = patterns.filter((p) => typeof p === "string" && p.trim().length >= 3).slice(0, 100);
}

export function getInspectorFalsePositiveAllowlist(): string[] {
  return [...dynamicAllowlistPatterns];
}

function decodeLayers(input: string): string {
  let decoded = input;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  // Decode basic HTML numeric entities like &#x3c;script&#x3e;
  decoded = decoded
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp < 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\d+);?/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp < 0x10ffff ? String.fromCodePoint(cp) : _;
    });
  return decoded;
}

export function sanitizeExcerpt(raw: string, maxLen = 240): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function isHoneypotPath(pathname: string): boolean {
  const clean = pathname.trim();
  return HONEYPOT_PATH_PATTERNS.some((re) => re.test(clean));
}

export function inspectUserAgent(userAgent: string | null | undefined): InspectionMatch | null {
  if (!userAgent) return null;
  for (const s of SCANNER_UA_PATTERNS) {
    if (s.pattern.test(userAgent)) {
      return {
        eventType: "scanner_detected",
        severity: "high",
        ruleId: s.id,
        excerpt: sanitizeExcerpt(userAgent, 180),
      };
    }
  }
  return null;
}

/**
 * Inspects a single string value (plain + URL/entity-decoded) against attack signatures.
 */
export function inspectStringForAttacks(
  raw: string,
  options?: { allowlist?: string[] }
): InspectionMatch | null {
  if (!raw || raw.length < 4) return null;
  const allowlist = options?.allowlist ?? dynamicAllowlistPatterns;
  const candidate = raw.slice(0, 8192);
  const decoded = decodeLayers(candidate);

  if (allowlist.length > 0) {
    const low = decoded.toLowerCase();
    if (allowlist.some((p) => low.includes(p.toLowerCase()))) {
      return null;
    }
  }

  for (const rule of DETECTION_RULES) {
    if (rule.pattern.test(candidate) || rule.pattern.test(decoded)) {
      return {
        eventType: rule.eventType,
        severity: rule.severity,
        ruleId: rule.id,
        excerpt: sanitizeExcerpt(candidate, 240),
      };
    }
  }
  return null;
}

/**
 * Recursively inspects parsed JSON / query objects for attack payloads.
 */
export function inspectPayloadForAttacks(
  value: unknown,
  options?: { ignoreKeys?: string[]; allowlist?: string[] },
  depth = 0
): InspectionMatch | null {
  if (depth > 12 || value === null || value === undefined) return null;
  const ignore = new Set(options?.ignoreKeys ?? []);

  if (typeof value === "string") {
    return inspectStringForAttacks(value, { allowlist: options?.allowlist });
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = inspectPayloadForAttacks(item, options, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (ignore.has(k)) continue;
      const keyHit = inspectStringForAttacks(k, { allowlist: options?.allowlist });
      if (keyHit) return keyHit;
      const valHit = inspectPayloadForAttacks(v, options, depth + 1);
      if (valHit) return valHit;
    }
  }
  return null;
}

/**
 * Edge/Middleware-safe HTTP request URL + header inspection (zero Node built-ins needed).
 */
export function inspectHttpRequestSurface(input: {
  pathname: string;
  search: string;
  userAgent: string | null;
  referer: string | null;
}): InspectionMatch | null {
  if (isHoneypotPath(input.pathname)) {
    return {
      eventType: "honeypot_triggered",
      severity: "high",
      ruleId: "honeypot_endpoint",
      excerpt: sanitizeExcerpt(input.pathname, 180),
    };
  }

  const uaHit = inspectUserAgent(input.userAgent);
  if (uaHit) return uaHit;

  const pathHit = inspectStringForAttacks(input.pathname);
  if (pathHit) return pathHit;

  if (input.search) {
    const searchHit = inspectStringForAttacks(input.search);
    if (searchHit) return searchHit;
  }

  if (input.referer) {
    // Only inspect referer for explicit XSS/SQLi/CMDi header injection (not normal URLs)
    const refHit = inspectStringForAttacks(input.referer);
    if (refHit && refHit.eventType !== "ssrf_probe") return refHit;
  }

  return null;
}
