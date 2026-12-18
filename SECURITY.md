# Security Policy, Architecture & Incident Response — Quantum Forge Labs Careers

This document describes the defence-in-depth controls, **AEGIS (Adaptive Encryption Guardian Intelligence System)** command centre, NDPA 2023 compliance safeguards, key rotation runbooks, and OWASP Top 10 / ASVS Level 2 mapping for the Quantum Forge Labs Recruitment Platform.

---

## 1. Reporting a Vulnerability & Incident Response

1. **Triage in AEGIS (`/admin/aegis`)**:
   - Inspect live threat telemetry under **Threat Events** (payload excerpts are strictly escaped and non-executable).
   - Verify SHA-256 hash-chain integrity via the **Chain Verified** indicator in the AEGIS header.
   - Use **passkey verification** (10-minute elevated window for the current session) to unblock IPs, update the never-block allowlist, export forensic CSVs, or revoke compromised staff sessions.
2. **Containment**:
   - Active brute-force, honeypot, malware, and flood sources are auto-blocked with escalating temporary durations (loopback & office allowlist IPs are protected from accidental lockout).
   - For a compromised staff account, open **AEGIS → Staff Activity**, inspect their login history and action trail, revoke active sessions, and disable the user in **Settings & Privacy** (revokes all sessions immediately).
3. **NDPA 2023 Breach Notification**:
   - Under the Nigeria Data Protection Act (NDPA) 2023, personal data breaches likely to pose high risk to applicants must be assessed immediately and reported to the Nigeria Data Protection Commission (NDPC) within **72 hours** of awareness.

---

## 2. Key & Secret Rotation Runbook

Rotate secrets immediately if any exposure is suspected, and on a 90-day cadence in production:

| Secret / Credential | Rotation Procedure |
| --- | --- |
| `DATABASE_URL` | Create new role password in Neon / Postgres using least-privilege roles from `docs/db-roles.sql` (`qfl_app_runtime` & `qfl_analytics_ro`), update hosting env var, redeploy, revoke old credential. |
| `INTERNAL_WORKER_SECRET` | Generate 32-byte random hex (`openssl rand -hex 32`), update in hosting env + cron caller, redeploy. |
| `EMAIL_WEBHOOK_SECRET` | Rotate signing secret in Resend webhook settings and update `EMAIL_WEBHOOK_SECRET`. |
| `OPENAI_API_KEY` | Issue new restricted key in OpenAI dashboard, update server env (never `NEXT_PUBLIC_*`), revoke previous key. |
| `RESEND_API_KEY` | Generate new domain-scoped send key in Resend, update env, revoke old key. |
| `BLOB_READ_WRITE_TOKEN` | Rotate private Vercel Blob token in Vercel Storage settings and redeploy. |
| Staff Sessions | Call `DELETE /api/v1/admin/auth/sessions?all=true` or revoke per-user in **AEGIS → Staff Activity**. |

---

## 3. Production Hosting, WAF & Proxy Configuration

- **Cloudflare / Vercel WAF**:
  - Enable TLS 1.3 + Automatic HTTPS Rewrites + HSTS (`max-age=31536000; includeSubDomains`).
  - Set `TRUST_PROXY=true` and `TRUSTED_PROXY_IPS=<proxy-egress-ips>` so `getClientIp()` cannot be spoofed via forged `X-Forwarded-For` headers.
  - Enable Cloudflare Turnstile and set `TURNSTILE_SECRET_KEY` for public application bot defence.
- **ClamAV Enterprise Scanning**:
  - Run `clamd` on an internal private network (never publicly exposed) and configure `CLAMAV_HOST`, `CLAMAV_PORT=3310`, and `CLAMAV_REQUIRED=true`. When unreachable, uploads **fail closed** and remain quarantined.
- **Shared Rate Limiting**:
  - Configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for multi-instance distributed rate limits.
- **Database Isolation**:
  - Apply `docs/db-roles.sql` so the app runs as `qfl_app_runtime` (no `DROP`/`CREATE`/superuser, no `DELETE` on `security_events`, `audit_log`, or `ai_usage_events`) and analytics use `qfl_analytics_ro`.

---

## 4. Third-Party Data Flows & Minimisation

| Provider | Purpose | Data Sent & Minimisation |
| --- | --- | --- |
| **Resend** | Candidate receipts, interview updates, referee links, staff onboarding, verification codes and account changes | Recipient name, email, and templated message only. Single-use tokens are masked in staff communication previews. |
| **OpenAI (Sol & Terra)** | Admin Intelligence analyst & optional rubric screening | PII redaction ON by default (`ai_allow_pii_to_openai=false`): only opaque candidate IDs (`Candidate QFL-APP-...`) and aggregates are sent unless an Admin with Step-Up explicitly enables PII sharing. |
| **Vercel Blob (Optional)** | Private CV PDF storage | Stores only CDR-reconstructed clean PDFs under random UUID + SHA-256 keys (never original filenames). |

---

## 5. OWASP Top 10 (2021) & OWASP ASVS Level 2 Compliance Checklist

| Standard | Control Implemented | Code Location |
| --- | --- | --- |
| **A01 Broken Access Control** | Deny-by-default server-side RBAC + per-requisition IDOR checks; `aegis:view`/`aegis:manage` + Super-Admin-only Staff Activity; UI hides unusable routes & controls; IDOR/escalation emits AEGIS events | `src/lib/auth.ts`, `src/lib/admin-capabilities.ts`, `src/services/aegis-service.ts` |
| **A02 Cryptographic Failures** | `scrypt` password hashing with constant-time compare; SHA-256 hashed session tokens & single-use OTPs; TLS/HSTS headers; SHA-256 hash-chained `security_events` & `audit_log` | `src/lib/crypto.ts`, `src/services/security-events-service.ts`, `src/middleware.ts` |
| **A03 Injection** | 100% parameterised Drizzle & `$1..$N` queries; explicit `ORDER BY` allowlists; strict Zod `.strict()` + Unicode NFC + prototype-pollution stripping; secondary attack inspector | `src/lib/security/input-guard.ts`, `src/lib/security/inspector.ts`, `src/services/search-service.ts` |
| **A04 Insecure Design** | PDF-only upload pipeline with isolated child-process sandbox, active-content/hex-obfuscation/encryption/bomb rejection, fail-closed ClamAV, and CDR clean rebuild | `src/lib/documents.ts`, `src/lib/security/pdf-sandbox-worker.mjs`, `src/lib/security/pdf-cdr.ts`, `src/lib/security/av-scanner.ts` |
| **A05 Security Misconfiguration** | Strict CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, COOP/CORP, strict CORS allowlist, `poweredByHeader: false`, `productionBrowserSourceMaps: false`, non-root `Dockerfile` | `src/middleware.ts`, `next.config.ts`, `Dockerfile` |
| **A06 Vulnerable Components** | Removed unused `jszip` & `mammoth`; pinned Next.js `15.5.9`; automated `pnpm audit --audit-level=high`, SBOM & Semgrep in CI; AEGIS Dependencies & Runtime Versions tabs | `.github/workflows/security.yml`, `src/services/aegis-service.ts` |
| **A07 Identification & Auth Failures** | Per-IP & per-account rate limits, progressive delay, 15m lockout, credential-stuffing correlation, min-12 breached-password policy, WebAuthn user verification, 10m session-bound passkey elevation, 30m idle + 12h absolute session expiry | `src/app/api/v1/admin/auth/login/route.ts`, `src/app/api/v1/admin/auth/passkey/route.ts`, `src/services/stepup-service.ts`, `src/lib/security/password-policy.ts` |
| **A08 Software & Data Integrity** | HMAC-verified webhooks, idempotent submissions, immutable append-only hash-chained security & audit ledgers with chain-verification UI | `src/services/security-events-service.ts`, `src/lib/email.ts` |
| **A09 Security Logging & Monitoring** | Non-blocking `emitSecurityEvent()` queue, rolling-window deduplication, auto-block + allowlist protection, SSE live dashboard, throttled High/Critical alerts, Super-Admin Staff Activity trail, redacting logger | `src/services/security-events-service.ts`, `src/lib/security/logger.ts`, `src/components/admin/AegisDashboardClient.tsx` |
| **A10 SSRF** | Complete IPv4/IPv6 private/loopback/link-local/metadata SSRF validator on candidate links, webhooks, and Vercel Blob URLs; strict relative `returnTo` allowlist | `src/lib/security/url-safety.ts`, `src/services/worker-service.ts`, `src/lib/storage.ts` |


---

## AEGIS Critical-Threat Email Alerts, Auto-Responder & DNS Requirements

### Admin Portal Route & Security Alert Configuration
- Staff admin portal is hosted exclusively under `/pro-admin` (API under `/api/v1/pro-admin`). Legacy `/admin` paths return `404`.
- **Environment variables:**
  - `SECURITY_ALERT_FROM`: dedicated verified sender address (e.g. `AEGIS Security <security-alerts@quantumforgelabs.com>`).
  - `SECURITY_ALERT_FALLBACK_EMAIL`: fallback recipient if zero active `role='admin'` users exist in Postgres.
  - `SECURITY_EMAIL_DRY_RUN`: set to `true` in staging/testing to render and log redacted alerts without sending.
  - `AEGIS_AI_AUTONOMY_DEFAULT`: `off` | `suggest_only` | `auto_low_risk` (default) | `auto_low_and_medium`.
  - `AEGIS_AI_RESPONDER_KILL_SWITCH`: set to `true` to globally pause all automated containment immediately.

### Required DNS Records for Email Deliverability (SPF, DKIM, DMARC)
Configure these DNS records on your verified Resend sending domain (`quantumforgelabs.com`):
1. **SPF (`TXT @`):** `v=spf1 include:amazonses.com ~all` (or the exact Resend-provided SPF value).
2. **DKIM (`TXT resend._domainkey`):** Add the 2048-bit RSA DKIM public key TXT records provided by Resend Dashboard → Domains.
3. **DMARC (`TXT _dmarc`):** `v=DMARC1; p=quarantine; rua=mailto:dmarc@quantumforgelabs.com; pct=100; adkim=s; aspf=s` (escalate to `p=reject` once alignment is verified).
4. **TLS & Headers:** All AEGIS emails are transmitted over HTTPS/TLS to Resend with `Auto-Submitted: auto-generated`, unique `Message-ID`, `X-Priority: 1` (for critical alerts), zero tracking pixels, defanged IPs/URLs, and strict HTML escaping.

### Incident Response Runbook
1. **T1 Critical Alert received:** Sign in to `/pro-admin/aegis?tab=incidents`, inspect the incident drawer, verify outcome (`attempt_blocked` vs `attempt_may_have_succeeded`), and review playbook fix guidance.
2. **T2 Auto-Resolved received:** Review the verified remediation actions table. If a legitimate user was affected, click **Undo** (requires Passkey Step-Up) and mark the incident **False Positive**.
3. **T3 Manual Action Needed received:** Immediate human containment required (e.g. allowlist skip, hourly cap hit, or `suggest_only` approval). Review proposed actions and click **Approve** with Passkey Step-Up or manually block/revoke sessions.
4. **Possible Personal Data Exposure (`attempt_may_have_succeeded`):** Escalate immediately to the Data Protection Officer to assess **NDPA 2023 72-hour NDPC breach notification** obligations.
