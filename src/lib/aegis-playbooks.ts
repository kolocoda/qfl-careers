import type { SecurityEventType, SecurityIncidentOutcome } from "@/db/schema";
import { sanitizeEmailAttackerField } from "./security/email-defang";

export type ResponderActionType =
  | "temp_ip_block"
  | "tighten_rate_limit"
  | "revoke_session"
  | "quarantine_upload"
  | "temp_form_challenge"
  | "temp_account_lock"
  | "force_password_reset_and_revoke"
  | "suspend_export_capability";

export interface ResponderActionMeta {
  type: ResponderActionType;
  label: string;
  riskTier: "low" | "medium";
  description: string;
  reversible: boolean;
  defaultEnabled: boolean;
}

export const ALLOWED_RESPONDER_ACTIONS: Record<ResponderActionType, ResponderActionMeta> = {
  temp_ip_block: {
    type: "temp_ip_block",
    label: "Temporary IP block",
    riskTier: "low",
    description: "Temporarily blocks the offending IP address with escalating duration (skips allowlisted IPs).",
    reversible: true,
    defaultEnabled: true,
  },
  tighten_rate_limit: {
    type: "tighten_rate_limit",
    label: "Tighten IP rate limit",
    riskTier: "low",
    description: "Applies a strict temporary rate-limit multiplier for the attacking IP across API routes.",
    reversible: true,
    defaultEnabled: true,
  },
  revoke_session: {
    type: "revoke_session",
    label: "Revoke active session",
    riskTier: "low",
    description: "Immediately revokes the offending staff session so re-authentication with Passkey is required.",
    reversible: false,
    defaultEnabled: true,
  },
  quarantine_upload: {
    type: "quarantine_upload",
    label: "Quarantine upload & flag application",
    riskTier: "low",
    description: "Marks suspicious CV files quarantined and flags the linked application for manual security review.",
    reversible: true,
    defaultEnabled: true,
  },
  temp_form_challenge: {
    type: "temp_form_challenge",
    label: "Enable temporary public form challenge",
    riskTier: "low",
    description: "Enables strict Turnstile / anti-bot verification on public application and interest submission forms.",
    reversible: true,
    defaultEnabled: true,
  },
  temp_account_lock: {
    type: "temp_account_lock",
    label: "Temporarily lock targeted account",
    riskTier: "medium",
    description: "Locks a staff account under credential-stuffing attack for 30 minutes (never locks the last active admin).",
    reversible: true,
    defaultEnabled: false,
  },
  force_password_reset_and_revoke: {
    type: "force_password_reset_and_revoke",
    label: "Force credential reset & revoke all sessions",
    riskTier: "medium",
    description: "Revokes all active sessions on a suspected compromised account and requires admin recovery (never last active admin).",
    reversible: false,
    defaultEnabled: false,
  },
  suspend_export_capability: {
    type: "suspend_export_capability",
    label: "Suspend CSV/bulk export capability",
    riskTier: "medium",
    description: "Temporarily revokes `canExport` on an account exhibiting abnormal data exfiltration patterns.",
    reversible: true,
    defaultEnabled: false,
  },
};

export interface ThreatPlaybook {
  type: string;
  label: string;
  shortDescription: string;
  immediateStop: string[];
  recommendedSteps: string[];
  rootCauseFix: string[];
  whereToFix: (ctx: { path: string | null; handlerLocation: string }) => string[];
  verificationSteps: string[];
  defaultLowRiskActions: ResponderActionType[];
  optionalMediumRiskActions: ResponderActionType[];
}

export const NDPA_72H_BREACH_NOTICE =
  "Possible personal data exposure. Under the Nigeria Data Protection Act (NDPA 2023), a personal data breach may need to be reported to the Nigeria Data Protection Commission (NDPC) within 72 hours. Review the incident with your Data Protection Officer immediately.";

const ROUTE_HANDLER_MAP: Array<{ pattern: RegExp; location: string }> = [
  { pattern: /^\/api\/v1\/pro-admin\/auth\/login/i, location: "src/app/api/v1/pro-admin/auth/login/route.ts (POST)" },
  { pattern: /^\/api\/v1\/pro-admin\/auth\/passkey/i, location: "src/app/api/v1/pro-admin/auth/passkey/route.ts (POST)" },
  { pattern: /^\/api\/v1\/pro-admin\/auth\/sessions/i, location: "src/app/api/v1/pro-admin/auth/sessions/route.ts" },
  { pattern: /^\/api\/v1\/pro-admin\/exports/i, location: "src/app/api/v1/pro-admin/exports/route.ts (GET)" },
  { pattern: /^\/api\/v1\/pro-admin\/documents\/[^/]+\/download/i, location: "src/app/api/v1/pro-admin/documents/[id]/download/route.ts (GET)" },
  { pattern: /^\/api\/v1\/pro-admin\/applications\/[^/]+/i, location: "src/app/api/v1/pro-admin/applications/[id]/route.ts" },
  { pattern: /^\/api\/v1\/pro-admin\/applications/i, location: "src/app/api/v1/pro-admin/applications/route.ts" },
  { pattern: /^\/api\/v1\/pro-admin\/ops/i, location: "src/app/api/v1/pro-admin/ops/route.ts" },
  { pattern: /^\/api\/v1\/pro-admin\/jobs/i, location: "src/app/api/v1/pro-admin/jobs/* (route handlers)" },
  { pattern: /^\/api\/v1\/pro-admin\/intelligence/i, location: "src/app/api/v1/pro-admin/intelligence/* (AI routes)" },
  { pattern: /^\/api\/v1\/pro-admin\/aegis/i, location: "src/app/api/v1/pro-admin/aegis/* (AEGIS routes)" },
  { pattern: /^\/api\/v1\/pro-admin\/catalogue/i, location: "src/app/api/v1/pro-admin/catalogue/upload-pdf/route.ts" },
  { pattern: /^\/api\/search/i, location: "src/app/api/search/route.ts (GET)" },
  { pattern: /^\/api\/v1\/applications/i, location: "src/app/api/v1/applications/route.ts (POST)" },
  { pattern: /^\/api\/v1\/interests/i, location: "src/app/api/v1/interests/route.ts (POST)" },
  { pattern: /^\/api\/v1\/attempts\/[^/]+\/upload/i, location: "src/app/api/v1/attempts/[id]/upload/route.ts (POST)" },
  { pattern: /^\/api\/v1\/attempts/i, location: "src/app/api/v1/attempts/route.ts (POST)" },
  { pattern: /^\/api\/v1\/privacy-requests/i, location: "src/app/api/v1/privacy-requests/route.ts" },
  { pattern: /^\/api\/v1\/references/i, location: "src/app/api/v1/references/[token]/route.ts" },
  { pattern: /^\/api\/v1\/webhooks\/email/i, location: "src/app/api/v1/webhooks/email/route.ts (POST)" },
];

export function resolveRouteHandlerLocation(path: string | null | undefined): string {
  if (!path) return "Edge Middleware (src/middleware.ts)";
  const clean = path.split("?")[0];
  for (const entry of ROUTE_HANDLER_MAP) {
    if (entry.pattern.test(clean)) return entry.location;
  }
  return `Route ${sanitizeEmailAttackerField(clean, 100)} (inspected by src/middleware.ts)`;
}

const PLAYBOOKS: Record<SecurityEventType, ThreatPlaybook> = {
  sql_injection: {
    type: "sql_injection",
    label: "SQL Injection Attempt",
    shortDescription: "Attempted SQL syntax injection targeting a query parameter or JSON input.",
    immediateStop: [
      "Verify the attacking IP is blocked in AEGIS → Blocked IPs.",
      "Confirm the request returned HTTP 400/403 before reaching any database query.",
    ],
    recommendedSteps: [
      "Inspect the matched payload and target route in AEGIS Threat Events.",
      "Confirm no unexpected database error logs occurred during the attack window.",
      "Review whether related requests came from adjacent IPs in the same /24 subnet.",
    ],
    rootCauseFix: [
      "Verify the route handler uses strictly parameterised Drizzle ORM queries with zero string concatenation.",
      "Ensure the input parameter is validated by a strict Zod schema via parseStrictJson/parseStrictQuery.",
    ],
    whereToFix: ({ path, handlerLocation }) => [
      `Handler: ${handlerLocation}`,
      `Input validation: src/lib/security/input-guard.ts & Zod schema for ${path || "target route"}`,
      "Database layer: src/db/client.ts and the service queried by this route",
    ],
    verificationSteps: [
      "Confirm IP block is active in AEGIS Blocked IPs.",
      "Re-run pnpm test (security-and-aegis.test.ts) to confirm payload rejection.",
    ],
    defaultLowRiskActions: ["temp_ip_block", "tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  xss_payload: {
    type: "xss_payload",
    label: "Cross-Site Scripting (XSS) Payload",
    shortDescription: "Attempted script or HTML event-handler injection into an input field.",
    immediateStop: [
      "Block the source IP in AEGIS.",
      "Check whether any portion of the payload was stored in applications, notes, or profiles.",
    ],
    recommendedSteps: [
      "Verify the target endpoint rejected the payload at validation (HTTP 400/403).",
      "Inspect any recently submitted applicant or note records from this IP.",
    ],
    rootCauseFix: [
      "Verify all rendered fields use React text escaping (never dangerouslySetInnerHTML with user text).",
      "Verify strict Content-Security-Policy headers remain active in src/middleware.ts.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Handler: ${handlerLocation}`,
      "Output rendering: UI component rendering this field and src/middleware.ts (CSP header)",
    ],
    verificationSteps: [
      "Confirm no stored script tags exist in affected records.",
      "Verify CSP header on the affected page.",
    ],
    defaultLowRiskActions: ["temp_ip_block", "tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  brute_force: {
    type: "brute_force",
    label: "Brute Force / Credential Stuffing Attack",
    shortDescription: "Repeated failed sign-in attempts or multi-account credential spraying.",
    immediateStop: [
      "Confirm the attacking IP is blocked and per-account lockout is enforced.",
      "Revoke active sessions for any targeted staff account if suspicious sign-ins occurred.",
    ],
    recommendedSteps: [
      "Check AEGIS Staff Activity to verify whether any targeted account signed in from an unfamiliar IP.",
      "Verify Passkey authentication is enrolled on all active staff accounts.",
      "Review login rate-limit thresholds on /api/v1/pro-admin/auth/login.",
    ],
    rootCauseFix: [
      "Ensure all staff accounts require WebAuthn Passkeys and strong unique passwords.",
      "Keep breached-password checks and progressive login lockout enabled.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Auth handler: ${handlerLocation}`,
      "Staff accounts & passkey status: Pro-Admin → Settings & Privacy (/pro-admin/settings)",
      "Rate limiter: src/lib/rate-limit.ts",
    ],
    verificationSteps: [
      "Confirm attacker IP is blocked and failed login velocity dropped to zero.",
      "Verify no unauthorised active sessions exist in AEGIS → Staff Activity.",
    ],
    defaultLowRiskActions: ["temp_ip_block", "tighten_rate_limit"],
    optionalMediumRiskActions: ["temp_account_lock", "force_password_reset_and_revoke"],
  },
  failed_login: {
    type: "failed_login",
    label: "Repeated Failed Sign-In",
    shortDescription: "Multiple failed authentication attempts recorded against staff sign-in.",
    immediateStop: ["Throttle or block the source IP if failures continue."],
    recommendedSteps: [
      "Confirm whether a staff member mistyped credentials or an automated script is probing accounts.",
    ],
    rootCauseFix: ["Review login rate limits and enforce Passkeys on all accounts."],
    whereToFix: ({ handlerLocation }) => [`Auth handler: ${handlerLocation}`, "Pro-Admin → Settings & Privacy"],
    verificationSteps: ["Monitor AEGIS Threat Events for further failures from this IP."],
    defaultLowRiskActions: ["tighten_rate_limit"],
    optionalMediumRiskActions: ["temp_account_lock"],
  },
  path_traversal: {
    type: "path_traversal",
    label: "Path Traversal Attempt",
    shortDescription: "Attempted directory traversal (../ or encoded path escape) targeting server files.",
    immediateStop: ["Block the attacking IP immediately in AEGIS."],
    recommendedSteps: [
      "Verify the request was rejected at Edge middleware (HTTP 403).",
      "Confirm no local files outside private storage were accessed.",
    ],
    rootCauseFix: [
      "Confirm all file paths are resolved with path.resolve() and asserted inside the allowed root directory.",
      "Verify CV uploads use generated UUID storage keys and never user-supplied filenames.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Handler: ${handlerLocation}`,
      "Storage path safety: src/lib/storage.ts and src/lib/documents.ts",
    ],
    verificationSteps: ["Confirm IP is blocked and private storage root checks pass."],
    defaultLowRiskActions: ["temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  command_injection: {
    type: "command_injection",
    label: "OS Command Injection Attempt",
    shortDescription: "High-priority shell metacharacter or command-chaining payload detected in input.",
    immediateStop: [
      "Block the source IP immediately and treat as HIGH priority.",
      "Check server runtime logs in Vercel to confirm no child process executed unexpected arguments.",
    ],
    recommendedSteps: [
      "Audit the target endpoint and confirm it rejected the request before processing.",
      "Inspect any concurrent events from the same IP or ASN.",
    ],
    rootCauseFix: [
      "Never invoke shell commands with user input; use argument arrays (execFile/spawn with shell: false) only where strictly required.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Handler: ${handlerLocation}`,
      "Process execution audit: src/lib/documents.ts and src/lib/security/pdf-cdr.ts",
    ],
    verificationSteps: ["Confirm IP block is enforced and zero shell execution occurred."],
    defaultLowRiskActions: ["temp_ip_block", "tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  ssrf_probe: {
    type: "ssrf_probe",
    label: "Server-Side Request Forgery (SSRF) Probe",
    shortDescription: "Attempted access to internal, loopback, or cloud metadata IP addresses (e.g. 169.254.169.254).",
    immediateStop: [
      "Block the source IP immediately.",
      "Confirm the server did not issue an outbound HTTP request to private/metadata IP ranges.",
    ],
    recommendedSteps: [
      "Inspect the target route and payload excerpt in AEGIS.",
      "Verify outbound fetch guards block private IPv4/IPv6/link-local/metadata ranges.",
    ],
    rootCauseFix: [
      "Ensure every server-side URL fetch passes through isSafePublicHttpsUrl() in src/lib/security/url-safety.ts.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Handler: ${handlerLocation}`,
      "SSRF guard: src/lib/security/url-safety.ts",
    ],
    verificationSteps: ["Confirm IP is blocked and SSRF unit tests pass."],
    defaultLowRiskActions: ["temp_ip_block", "tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  ddos_flood: {
    type: "ddos_flood",
    label: "DDoS / Sustained API Flood",
    shortDescription: "Sustained high-velocity request flood exceeding API rate-limit thresholds.",
    immediateStop: [
      "Confirm the attacking IP is blocked and rate limits are tightened.",
      "Enable Vercel Firewall Attack Challenge Mode or Cloudflare Under Attack mode if distributed across many IPs.",
    ],
    recommendedSteps: [
      "Check whether traffic originates from a single IP or a distributed botnet.",
      "Verify Neon Postgres and Upstash Redis health in AEGIS → Service Status.",
    ],
    rootCauseFix: [
      "Review per-route rate limits and ensure Upstash Redis distributed rate limiting is active.",
      "Enable Turnstile bot challenges on targeted public intake endpoints.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Target route: ${handlerLocation}`,
      "Rate limiting: src/lib/rate-limit.ts and Vercel Dashboard → Firewall",
    ],
    verificationSteps: ["Confirm request rate returned to baseline and Service Status is healthy."],
    defaultLowRiskActions: ["temp_ip_block", "tighten_rate_limit", "temp_form_challenge"],
    optionalMediumRiskActions: [],
  },
  rate_limit_exceeded: {
    type: "rate_limit_exceeded",
    label: "API Rate Limit Exceeded",
    shortDescription: "Client exceeded allowed request quota within the sliding rate-limit window.",
    immediateStop: ["Tighten rate limits for this IP; block temporarily if abuse persists."],
    recommendedSteps: ["Check whether this is an automated scraper or legitimate burst traffic."],
    rootCauseFix: ["Tune route rate-limit thresholds and caching headers in src/lib/rate-limit.ts."],
    whereToFix: ({ handlerLocation }) => [`Route: ${handlerLocation}`, "src/lib/rate-limit.ts"],
    verificationSteps: ["Verify 429 responses stopped further load."],
    defaultLowRiskActions: ["tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  malicious_upload: {
    type: "malicious_upload",
    label: "Malicious File Upload Attempt",
    shortDescription: "Disguised executable, polyglot, double-extension, or non-PDF payload rejected at upload.",
    immediateStop: [
      "Confirm the file was rejected/quarantined and never stored as clean.",
      "Block repeat-offending IPs.",
    ],
    recommendedSteps: [
      "Inspect the associated submission attempt or application in Pro-Admin → Applications.",
      "Check AEGIS Fraud Detections for repeat submissions from the same applicant or IP.",
    ],
    rootCauseFix: [
      "Confirm PDF-only magic-byte validation, CDR sanitisation, and sandboxed parsing remain active.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Upload handler: ${handlerLocation}`,
      "PDF pipeline: src/lib/documents.ts & src/lib/security/pdf-sandbox-worker.mjs",
    ],
    verificationSteps: ["Verify quarantined file cannot be downloaded via /api/v1/pro-admin/documents/[id]/download."],
    defaultLowRiskActions: ["quarantine_upload", "temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  malware_detected: {
    type: "malware_detected",
    label: "Malware Signature Detected in Upload",
    shortDescription: "Antivirus / signature scanner detected malicious content (or EICAR) in an uploaded file.",
    immediateStop: [
      "Confirm the file is quarantined, marked infected, and blocked from download or AI parsing.",
      "Confirm the uploading IP is blocked.",
    ],
    recommendedSteps: [
      "Review any other applications submitted from the same IP or email address.",
      "Verify AV scanner health in AEGIS → Service Status.",
    ],
    rootCauseFix: [
      "Keep ClamAV / signature scanner operational with fail-closed quarantine.",
      "Never serve un-sanitised uploads inline.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Upload handler: ${handlerLocation}`,
      "AV scanner: src/lib/security/av-scanner.ts & src/lib/documents.ts",
    ],
    verificationSteps: ["Confirm document scan_status = 'infected' and IP is in Blocked IPs."],
    defaultLowRiskActions: ["quarantine_upload", "temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  suspicious_pdf: {
    type: "suspicious_pdf",
    label: "Suspicious Active-Content PDF Blocked",
    shortDescription: "Uploaded PDF contained active scripts, launch actions, embedded files, or decompression-bomb structures.",
    immediateStop: ["Confirm the PDF was rejected/quarantined before extraction."],
    recommendedSteps: ["Check if the applicant uploaded an infected or tampered CV template."],
    rootCauseFix: ["Maintain active-content keyword inspection and PDF CDR reconstruction."],
    whereToFix: ({ handlerLocation }) => [
      `Upload handler: ${handlerLocation}`,
      "PDF inspector: src/lib/security/pdf-sandbox-worker.mjs",
    ],
    verificationSteps: ["Confirm no text was extracted from the rejected PDF."],
    defaultLowRiskActions: ["quarantine_upload", "temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  privilege_escalation_attempt: {
    type: "privilege_escalation_attempt",
    label: "Privilege Escalation Attempt",
    shortDescription: "A staff session attempted an administrative action beyond its assigned role or permissions.",
    immediateStop: [
      "Revoke the offending session immediately and review the user's recent actions.",
      "Verify the action returned HTTP 403 and no role or permission changed.",
    ],
    recommendedSteps: [
      "Inspect the user's full trail in AEGIS → Staff Activity.",
      "Confirm with the staff member whether their account or device was compromised.",
    ],
    rootCauseFix: [
      "Audit server-side RBAC checks (`requireStaffRequest` and `verifyPermission`) on the target route.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Handler: ${handlerLocation}`,
      "RBAC & auth: src/lib/auth.ts and Pro-Admin → Settings & Privacy",
    ],
    verificationSteps: ["Verify the session is revoked and no unauthorised permission mutations exist in audit_log."],
    defaultLowRiskActions: ["revoke_session"],
    optionalMediumRiskActions: ["force_password_reset_and_revoke"],
  },
  idor_attempt: {
    type: "idor_attempt",
    label: "Unauthorised Object Access (IDOR / BOLA) Attempt",
    shortDescription: "An authenticated user attempted to read or modify a requisition, application, or CV outside their assigned scope.",
    immediateStop: [
      "Revoke the offending session if repeated probing is observed.",
      "Confirm HTTP 403 was returned and zero out-of-scope records were disclosed.",
    ],
    recommendedSteps: [
      "Inspect the user's requisition assignments in Pro-Admin → Settings & Privacy.",
      "Audit recent reads by this user in AEGIS → Staff Activity.",
    ],
    rootCauseFix: [
      "Verify object-level `getScopedRequisitionIds()` / `verifyPermission({ requisitionId })` checks on the target endpoint.",
    ],
    whereToFix: ({ handlerLocation }) => [`Handler: ${handlerLocation}`, "Scoping logic: src/lib/auth.ts"],
    verificationSteps: ["Confirm zero out-of-scope data returned and session status is reviewed."],
    defaultLowRiskActions: ["revoke_session", "tighten_rate_limit"],
    optionalMediumRiskActions: ["suspend_export_capability"],
  },
  data_exfiltration_suspected: {
    type: "data_exfiltration_suspected",
    label: "Suspected Bulk Data Exfiltration",
    shortDescription: "Abnormal volume of CV downloads or bulk CSV exports detected within a short time window.",
    immediateStop: [
      "Revoke the user's active session immediately.",
      "Suspend bulk export capability (`canExport`) until verified with the user.",
    ],
    recommendedSteps: [
      "Review every downloaded CV and CSV export in Pipeline & Audit and AEGIS → Staff Activity.",
      "Assess whether personal applicant data left the organisation and evaluate NDPA 72-hour notification duties.",
    ],
    rootCauseFix: [
      "Verify Passkey Step-Up (`requireStepUp`) and download rate limits remain enforced on export and CV endpoints.",
    ],
    whereToFix: ({ handlerLocation }) => [
      `Endpoint: ${handlerLocation}`,
      "Exfiltration detector: src/lib/security/exfiltration.ts & Pro-Admin → Settings & Privacy",
    ],
    verificationSteps: ["Verify session is revoked and `canExport` is disabled for the account."],
    defaultLowRiskActions: ["revoke_session"],
    optionalMediumRiskActions: ["suspend_export_capability", "force_password_reset_and_revoke"],
  },
  auth_bypass_attempt: {
    type: "auth_bypass_attempt",
    label: "Authentication Bypass Attempt",
    shortDescription: "Attempted access to a protected staff or internal endpoint with forged, expired, or missing credentials.",
    immediateStop: ["Block the attacking IP and confirm HTTP 401/403 was enforced."],
    recommendedSteps: ["Verify internal secrets (`INTERNAL_WORKER_SECRET`) are rotated if an internal route was targeted."],
    rootCauseFix: ["Audit authentication middleware and constant-time secret verification on the target route."],
    whereToFix: ({ handlerLocation }) => [`Handler: ${handlerLocation}`, "Auth library: src/lib/auth.ts"],
    verificationSteps: ["Confirm unauthenticated requests return 401 on the targeted route."],
    defaultLowRiskActions: ["temp_ip_block", "revoke_session"],
    optionalMediumRiskActions: [],
  },
  invalid_token: {
    type: "invalid_token",
    label: "Invalid Token / Webhook Signature Failure",
    shortDescription: "Forged or invalid MFA code, webhook HMAC signature, or session token submitted.",
    immediateStop: ["Throttle or block the source IP if repeated failures occur."],
    recommendedSteps: ["Check whether an external webhook secret is out of sync or an attacker is probing endpoints."],
    rootCauseFix: ["Verify HMAC signing secrets and single-use token expiration logic."],
    whereToFix: ({ handlerLocation }) => [`Handler: ${handlerLocation}`, "Crypto helpers: src/lib/crypto.ts"],
    verificationSteps: ["Confirm invalid tokens are rejected with 401."],
    defaultLowRiskActions: ["tighten_rate_limit", "temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  csrf_failure: {
    type: "csrf_failure",
    label: "Cross-Site Request Forgery (CSRF) Blocked",
    shortDescription: "State-changing request blocked due to cross-site Origin, Referer, or CSRF token mismatch.",
    immediateStop: ["Verify the cross-site mutation was rejected with HTTP 403."],
    recommendedSteps: ["Inspect the Referer/Origin to determine if a malicious site targeted a signed-in admin."],
    rootCauseFix: ["Ensure SameSite cookies and verifyCsrfProtection() remain enforced on all mutation routes."],
    whereToFix: ({ handlerLocation }) => [`Handler: ${handlerLocation}`, "CSRF guard: src/lib/security/csrf.ts"],
    verificationSteps: ["Confirm no state mutation occurred."],
    defaultLowRiskActions: ["tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  bot_activity: {
    type: "bot_activity",
    label: "Automated Bot / Spam Activity",
    shortDescription: "Automated submission or Turnstile verification failure detected on a public form.",
    immediateStop: ["Enable temporary strict public form challenge and rate-limit the source IP."],
    recommendedSteps: ["Check AEGIS Fraud Detections for spam applications from this IP."],
    rootCauseFix: ["Ensure Cloudflare Turnstile keys are configured in production environment variables."],
    whereToFix: ({ handlerLocation }) => [`Form endpoint: ${handlerLocation}`, "src/lib/security/bot-protection.ts"],
    verificationSteps: ["Verify bot submissions are rejected."],
    defaultLowRiskActions: ["temp_form_challenge", "tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
  honeypot_triggered: {
    type: "honeypot_triggered",
    label: "Honeypot Trap Triggered",
    shortDescription: "Automated scanner or bot accessed a decoy admin/config endpoint or filled a hidden honeypot field.",
    immediateStop: ["Confirm the scanner IP was immediately blocked in AEGIS."],
    recommendedSteps: ["Informational: verify no real sensitive file or legacy endpoint is exposed."],
    rootCauseFix: ["Keep Edge honeypot rules active in src/lib/security/inspector.ts."],
    whereToFix: ({ handlerLocation }) => [`Trap: ${handlerLocation}`, "src/lib/security/inspector.ts"],
    verificationSteps: ["Verify the scanner IP is listed in AEGIS Blocked IPs."],
    defaultLowRiskActions: ["temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  scanner_detected: {
    type: "scanner_detected",
    label: "Automated Vulnerability Scanner Detected",
    shortDescription: "Known attack scanner signature (e.g. sqlmap, nikto, nuclei, burp) detected in request headers.",
    immediateStop: ["Confirm the scanner IP is blocked in AEGIS."],
    recommendedSteps: ["Informational: review AEGIS Threat Events for any probe that returned HTTP 200."],
    rootCauseFix: ["Keep WAF/Edge inspection rules and strict schema validation active."],
    whereToFix: ({ handlerLocation }) => [`Target: ${handlerLocation}`, "src/lib/security/inspector.ts"],
    verificationSteps: ["Confirm IP block is enforced."],
    defaultLowRiskActions: ["temp_ip_block"],
    optionalMediumRiskActions: [],
  },
  notification_failure: {
    type: "notification_failure",
    label: "Security Alert Email Delivery Failure",
    shortDescription: "A critical AEGIS security email exhausted retries and entered dead-letter state.",
    immediateStop: [
      "Check Resend API key, verified sending domain, and DNS (SPF/DKIM/DMARC).",
      "Inspect Pipeline & Audit → Outbox Jobs and replay the failed delivery once resolved.",
    ],
    recommendedSteps: [
      "Verify secondary webhook escalation is configured in AEGIS → Notification Settings.",
      "Review the underlying security incident directly in AEGIS.",
    ],
    rootCauseFix: ["Confirm Resend domain verification and `SECURITY_ALERT_FROM` / `EMAIL_FROM` settings."],
    whereToFix: () => [
      "Email dispatcher: src/lib/email.ts & src/services/worker-service.ts",
      "Pro-Admin → Pipeline & Audit (/pro-admin/pipeline) & AEGIS → Notification Settings",
    ],
    verificationSteps: ["Send a [TEST] security alert email from AEGIS and confirm status = sent."],
    defaultLowRiskActions: [],
    optionalMediumRiskActions: [],
  },
  other: {
    type: "other",
    label: "Security Policy Violation",
    shortDescription: "Suspicious request rejected by AEGIS security validation rules.",
    immediateStop: ["Inspect the event details in AEGIS and block the source IP if malicious."],
    recommendedSteps: ["Verify the request was rejected cleanly with no unintended state changes."],
    rootCauseFix: ["Review input validation schemas and security middleware rules."],
    whereToFix: ({ handlerLocation }) => [`Target: ${handlerLocation}`, "src/lib/security/input-guard.ts"],
    verificationSteps: ["Monitor for recurring events from this source."],
    defaultLowRiskActions: ["tighten_rate_limit"],
    optionalMediumRiskActions: [],
  },
};

export function getThreatPlaybook(type: string): ThreatPlaybook {
  return PLAYBOOKS[type as SecurityEventType] ?? PLAYBOOKS.other;
}

export function getOutcomeStatement(outcome: SecurityIncidentOutcome): string {
  if (outcome === "attempt_blocked") {
    return "The attack was BLOCKED at the security layer. Recorded response checks show no sign that protected data was accessed.";
  }
  if (outcome === "attempt_may_have_succeeded") {
    return "The attack MAY HAVE SUCCEEDED. Treat affected resources as potentially compromised until verified by an administrator.";
  }
  return "Outcome UNKNOWN. Verify affected routes, accounts, and logs immediately.";
}

export function buildPlaybookGuidance(input: {
  type: string;
  targetPath: string | null;
  outcome: SecurityIncidentOutcome;
}) {
  const pb = getThreatPlaybook(input.type);
  const handlerLocation = resolveRouteHandlerLocation(input.targetPath);
  const recommendedSteps = [...pb.recommendedSteps];
  if (input.outcome === "attempt_may_have_succeeded") {
    recommendedSteps.unshift(NDPA_72H_BREACH_NOTICE);
  }
  return {
    label: pb.label,
    shortDescription: pb.shortDescription,
    handlerLocation,
    immediateStop: pb.immediateStop,
    recommendedSteps,
    rootCauseFix: pb.rootCauseFix,
    whereToFix: pb.whereToFix({ path: input.targetPath, handlerLocation }),
    verificationSteps: pb.verificationSteps,
    ndpaNoticeRequired: input.outcome === "attempt_may_have_succeeded",
  };
}
