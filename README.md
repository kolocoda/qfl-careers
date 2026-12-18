# Quantum Forge Labs (QFL) Careers — Phase 1 Platform

Standalone recruitment, candidate intake, AI-assisted rubric screening, verification, and NDPA 2023 privacy platform for **Quantum Forge Labs (Enugu, Nigeria)**.

Built with **Next.js 15 (App Router, TypeScript)**, **Tailwind CSS v4**, **Drizzle ORM**, and **PostgreSQL** (embedded local **PGlite** for zero-setup development, drop-in cutover to **Neon Postgres** via `DATABASE_URL` with zero code changes).

---

## Quick Start (Local Prototype)

```bash
# 1. Install dependencies
pnpm install

# 2. Apply versioned PostgreSQL migrations + import all 64 QFL profiles + seed demo data
pnpm db:seed:demo

# 3. Start the app (development or production)
pnpm dev
# or:
pnpm build && pnpm start
```

Open **http://localhost:3000** for the public careers portal and **http://localhost:3000/admin/login** for the staff recruitment workspace.

### Staff sign-in and recovery

Returning staff choose **Sign in with a passkey** on `/admin/login`. Staff who already have a password but no passkey choose **First sign-in or temporary password**, enter their current credentials and complete any existing email verification. They must register a passkey and sign in with it before the workspace opens. Public applicants and referees continue without staff accounts.

- In **Settings → Add Staff Account**, the administrator sees a generated password once. It expires after 24 hours. Give it to the verified staff member through a private channel separate from the welcome email. The recipient verifies their work email, sets a password and registers a passkey.
- **Settings → Reset access** requires a different administrator to confirm the staff member’s identity. It signs them out, removes their passkey and recovery codes, and starts the same temporary password flow. Use this if the original handoff is lost or expired. A forgotten password alone does not interrupt passkey sign-in.
- Administrators receive five emergency codes at registration. Store them offline. **Lost your passkey or forgot your password?** accepts one of these codes with the current password or a work email verification code. After recovery, save the replacement codes.
- Run `pnpm db:create-admin` for the initial administrator. Set `ADMIN_EMAIL` and use a private terminal to see a generated temporary password. A supplied `ADMIN_PASSWORD` is treated as temporary and is required for non-interactive provisioning. Reissuing the initial temporary password is limited to unfinished bootstrap accounts.

**Welcome emails.** Settings and `pnpm db:create-admin` save each new account and its invitation together, then try sending the invitation immediately. The confirmation shows whether Resend accepted the message, the worker will retry, or delivery was suppressed, queued or saved locally. For failed invitations, check **Pipeline** and replay the existing job after correcting delivery settings. Reissuing a bootstrap password does not create another welcome email.

**Rollout.** Set `APP_ORIGIN` to the browser’s exact HTTPS origin, including a non-default port if applicable. Local development supports `http://localhost:3000` with `APP_ENV=development`. Keep the same host after enrolment. Verify delivery from the configured Resend domain first. During local testing set `EMAIL_TEST_SINK_ONLY=true` and retrieve verification codes from the private `.local-data/mail-sink/` files. Apply `drizzle/0004_staff_passkeys.sql` with the existing migration runner before switching traffic. It signs out legacy sessions. Retire older app instances at cutover.

### Demo Staff Accounts (Seeded by `pnpm db:seed:demo`)

| Role | Email | Password | Scope & Permissions |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@quantumforgelabs.com` | `QflAdmin2026!` | Full access: publish, decide, export CSV, view CVs, approve rubrics, settings, staff RBAC, NDPA erasure |
| **Recruiter** | `recruiter@quantumforgelabs.com` | `QflRecruit2026!` | All requisitions: publish, decide, export CSV, view CVs, communications log, pipeline replay |
| **Hiring Manager** | `hiring@quantumforgelabs.com` | `QflHiring2026!` | Scoped to assigned requisitions: decide, view CVs, approve rubrics |
| **Reviewer** | `reviewer@quantumforgelabs.com` | `QflReview2026!` | Scoped to assigned requisitions: read-only review (CV access disabled, cannot decide or export) |

> **Important (Local PGlite Lock)**: Because local file-backed PGlite (`.local-data/pglite`) holds a single-process file lock, stop `pnpm dev` / `pnpm start` before running CLI scripts (`pnpm db:migrate`, `pnpm db:import`, `pnpm db:seed:demo`). Automated tests (`pnpm test`) run in isolated in-memory PGlite (`pglite://memory`) and may write synthetic email files to the local sink.

---

## Connecting Neon Postgres (Drop-In Production Cutover)

Zero application code changes are required to switch from local PGlite to **Neon Postgres**:

1. Create a Neon PostgreSQL database and copy the **pooled** connection string (`postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=verify-full`).
2. Set `DATABASE_URL` in `.env.local` (locally) or Vercel Environment Variables:
   ```bash
   DATABASE_URL="postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=verify-full"
   ```
3. Run the idempotent SQL migrations and import the 64-profile QFL catalogue against Neon:
   ```bash
   pnpm db:migrate
   pnpm db:import
   ```
   *(Optional)* Seed initial staff/demo postings on a staging Neon branch with `pnpm db:seed:demo`, or create your initial Admin directly.
4. On Vercel production/preview deployments, set `SKIP_RUNTIME_MIGRATIONS="true"` after running `pnpm db:migrate` in CI/CD so serverless cold starts never run DDL. (If omitted, `applyMigrations` still guards DDL with Postgres `pg_advisory_lock`.)

---

## Production Environment Variables (Vercel / Hosted)

See `.env.example` for the complete template. Critical production variables:

| Variable | Required in Prod/Preview | Purpose |
| :--- | :---: | :--- |
| `DATABASE_URL` | Yes | Neon Postgres `postgresql://...?sslmode=verify-full` URL |
| `APP_ORIGIN` | Yes | Canonical public origin (e.g. `https://careers.quantumforgelabs.com`) |
| `APP_ENV` | Yes | `production` or `preview` (`preview` enforces `Disallow: /` in `robots.txt` and forces test mail sink) |
| `CORPORATE_SITE_URL` | Optional | Optional backlink to main corporate site; leave empty for 100% standalone operation |
| `INTERNAL_WORKER_SECRET` | Yes | Bearer secret for `POST /api/v1/internal/worker` (fails closed in prod/preview if unset) |
| `EMAIL_WEBHOOK_SECRET` | Yes | HMAC-SHA256 secret for `POST /api/v1/webhooks/email` (fails closed in prod/preview if unset) |
| `RESEND_API_KEY` | Prod email | Enables live Resend email delivery; when unset or in `preview`, emails write to `.local-data/mail-sink/` |
| `EMAIL_FROM` / `EMAIL_REPLY_TO` | Yes | Verified sender domain & recruitment support address |
| `BLOB_READ_WRITE_TOKEN` | Prod storage | Enables Vercel Blob storage for CVs; when unset, uses private local disk (`.local-data/private-storage/`) |
| `SKIP_RUNTIME_MIGRATIONS` | Recommended | Set `"true"` in Vercel after running `pnpm db:migrate` in CI |
| `OPENAI_API_KEY` | Intelligence AI | Server-side OpenAI API key for **6.2 Sol**, **6.1 Terra**, & **6 Luna** streaming chat, JD PDF parsing, and AEGIS summaries |
| `SECURITY_ALERT_FROM` | Optional | Dedicated verified sender for AEGIS security alert emails (defaults to `EMAIL_FROM`) |
| `SECURITY_ALERT_FALLBACK_EMAIL` | Recommended | Fallback alert mailbox used if zero active Admin users exist in DB |
| `SECURITY_EMAIL_DRY_RUN` | Optional (`false`) | Set `"true"` to render & log redacted security emails without sending |
| `AEGIS_AI_AUTONOMY_DEFAULT` | Optional (`auto_low_risk`) | Default AI Auto-Responder autonomy (`off` \| `suggest_only` \| `auto_low_risk` \| `auto_low_and_medium`) |
| `AEGIS_AI_RESPONDER_KILL_SWITCH` | Optional (`false`) | Set `"true"` to globally pause all automated AEGIS containment actions |
| `OPENAI_BASE_URL` | Optional | OpenAI-compatible base URL (defaults to `https://api.openai.com/v1`) |
| `AI_ENFORCE_LIMITS` | Optional (`false`) | Set `"true"` to enforce hard per-user token/cost quotas configured in `ai_user_limits` |
| `AI_MAX_OUTPUT_TOKENS` | Optional (`4096`) | Maximum output tokens per AI request |
| `AI_RATE_LIMIT_PER_MIN` | Optional (`20`) | Per-user AI requests-per-minute rate limit |
| `AI_CONVERSATION_RETENTION_DAYS` | Optional (`180`) | Default retention period for persisted Intelligence chats |

### Background Outbox Worker (Vercel Cron)
With `AUTO_RUN_WORKER=true`, Vercel starts processing queued work immediately after the response using Next.js `after()`. The private outbox schedule retries up to 30 jobs every 15 minutes. Check the deployment schedule and the oldest pending job in Pipeline before opening a role. Other hosts can use the following authenticated call every minute.
```http
POST /api/v1/internal/worker
Authorization: Bearer <INTERNAL_WORKER_SECRET>
```
The worker uses PostgreSQL `FOR UPDATE SKIP LOCKED` + lease-token fencing (`lease_token`) so overlapping invocations never double-claim jobs or commit stale writes after lease expiry.

---

## Finding applicants

Choose **Jobs → View applicants** to open a role with the highest advisory scores first. Approve the role’s rubric once to start scoring. Eligible applications that arrived before approval are picked up automatically. Across all roles, the inbox shows the newest first because different roles use different criteria. Use **Manual / Needs Review** to include people who requested a human review or whose evidence was incomplete. Screening never moves or rejects a candidate.

Search matches all terms across contact details, role, reference, tags, notes supplied by the applicant, screening answers and clean CVs the reviewer may access. Filter by stage, fit tier and minimum score. For a related vacancy, use the future contact filter to see only applicants who opted in and have not withdrawn. CSV export uses the same filters across all pages. Bulk selection only includes the visible page.

### Retention rollout

The private Vercel `retention` schedule runs every quarter hour, independently of screening. Only Vercel production permits applying the policy. The default `APPLY_RETENTION=false` logs preview counts only. Before enabling permanent deletion, review those counts, validate the configured periods and verify backups. Set `APPLY_RETENTION=true` to apply batches of at most 10 applications and 25 AI conversations per run. The default is 12 months after a final decision or campaign closure and 180 days after the last conversation update. The worker skips active applications and records without a known decision date. Private file purges use the existing retry queue. External hosts calling only the internal worker endpoint must schedule retention separately.

The private production `insights` schedule checks the saved frequency at 07:00 Lagos time. It saves one local summary per day, on Mondays for weekly schedules, or none when disabled. No email or external AI request is involved. Staff with limited access can only see their own summaries for their current requisition assignments.

## Architecture & PRD Compliance Summary

- **64-Profile Catalogue (`QFL-001`..`QFL-064`)**:
  - **54** direct employment roles (`NGN`), **2** expatriate leadership roles (`QFL-001`, `QFL-002`, `USD` + housing/flights/health/work-permit terms), **7** proposed POS talent-pool interest campaigns (`QFL-058`..`QFL-064`), and **1** internal contracted service (`QFL-057` Security Guard Services — blocked from employee requisitions, CV intake, AI scoring, `JobPosting` JSON-LD, and headcount).
  - Idempotent importer (`pnpm db:import` or `/pro-admin/catalogue`) never auto-publishes openings and flags local-edit conflicts for explicit resolution, plus **Upload JD PDF** (`6.1 Terra` + deterministic fallback) to parse external job descriptions into Batch 8 profiles and optional Draft Requisitions & AI Rubrics.
- **Public Candidate Portal**:
  - `/` (standalone careers landing page with local industrial photography), `/jobs` (live WAT-windowed roles + separate POS Interest tab), `/jobs/[slug]` (structured JD, compensation transparency, `JobPosting` JSON-LD ONLY on open employment roles), `/jobs/[slug]/apply` & `/jobs/[slug]/interest` (3-step intake with private CV upload, AI opt-out, stale-version 409 recovery, neutral idempotent receipt), `/received` (sessionStorage-only receipt, zero PII in URL), `/hiring-process`, `/privacy` (NDPA 2023 notice + explicit POST-verified rights request), and `/reference/[token]` (read-only GET + atomic single-use POST).
- **Universal Search (`Cmd/Ctrl+K`, `/`, `/admin/search`, `/search`)**:
  - Anchored in the top bar across every authenticated admin page with instant 200ms debounced grouped results (**Quick Menu**, **Applicants**, **CVs**, **Job Openings / Requisitions**, **Catalogue Profiles**, **POS Interest**), matched-text highlighting, keyboard navigation (`↑`/`↓`, `Enter`, `Tab`, `Esc`), per-user recent search history (last 10), and a shareable `/admin/search` full results page backed by PostgreSQL GIN `to_tsvector` full-text indexes and strict per-requisition + `canViewCv` RBAC scoping.
- **AI Intelligence Module (`/admin/intelligence`, `/intelligence`)**:
  - ChatGPT-style analyst workspace exposing **Sol** and **Terra** (configured in the `ai_models` table with Admin-editable OpenAI provider model IDs and per-1M token USD pricing in **Settings & Privacy**).
  - Read-only, Zod-validated, RBAC-scoped tool calling (`search_applicants`, `get_application_stats`, `get_pipeline_funnel`, `list_requisitions`, `get_requisition_detail`, `search_cvs`, `get_catalogue_stats`, `get_pos_interest_stats`, `get_communications_stats`, `get_audit_events`, `create_report`) with collapsible **"How I got this"** citations, prompt-injection data boundaries, default PII redaction (`ai_allow_pii_to_openai=false`), and full `ai_tool_calls` audit logs in **Pipeline & Audit**.
  - On-demand & scheduled **Platform Insights** plus on-the-fly **AI Report Builder** (`ai_reports` with immutable data snapshots, inline & full-page `/admin/reports/[id]` charts/tables, re-run, CSV export, print/PDF, and **Reports → AI-generated** library).
  - Append-only **`ai_usage_events`** token & point-in-time USD cost ledger, **AI Usage & Cost** admin dashboard with CSV export, and **`checkUsageAllowance()`** quota hooks (`ai_user_limits`, 80%/100% warnings, flip `AI_ENFORCE_LIMITS=true` to enforce).
- **Staff Recruitment Workspace (`/pro-admin`)**:
  - `/pro-admin`, `/pro-admin/catalogue`, `/pro-admin/jobs`, `/pro-admin/applications`, `/pro-admin/interest`, `/pro-admin/intelligence`, `/pro-admin/communications`, `/pro-admin/reports`, `/pro-admin/pipeline`, `/pro-admin/pipeline/logs`, `/pro-admin/aegis`, and `/pro-admin/settings`. Legacy `/admin` paths return `404`.
- **AI Screening & Human Control**:
  - Exact integer-weighted rubric math (`round(sum(weight * rating) / 4)`), verbatim whitespace-normalized excerpt verification against redacted text, automatic `needs_review` fallback on unreadable CVs or unverified quotes, prompt-injection flagging without score penalty, strict `ai_opt_out` enforcement, and human overrides preserved across reruns.
  - AI never changes stage, never rejects, and never sends candidate emails.
- **NDPA 2023 Privacy & Security**:
  - Race-safe `executeAuthorisedPrivacyDeletion` locks `applications FOR UPDATE`, scrubs all PII/answers/evaluations/documents, cancels pending outbox jobs, enqueues `purge_storage_object`, and is backed by PostgreSQL trigger `prevent_write_on_deleted_application()` blocking late writes.
- **AEGIS Security Command Centre (`/pro-admin/aegis`, `/aegis`) & Platform Hardening** (see [`SECURITY.md`](./SECURITY.md)):
  - **PDF-Only Upload Pipeline**: Rejects DOCX and all non-PDFs, validates magic bytes (`%PDF-1.x`/`2.0` at offset 0) and `%%EOF`, blocks double extensions/polyglots/encryption/active PDF markers (`/JS`, `/JavaScript`, `/OpenAction`, `/Launch`, `/EmbeddedFile`, hex `#xx` escapes)/decompression bombs inside an isolated child-process sandbox, integrates fail-closed ClamAV (`CLAMAV_HOST`/`CLAMAV_REQUIRED`), and performs Content Disarm & Reconstruction (CDR).
  - **Defence-in-Depth & Step-Up Auth**: Strict Zod `.strict()` + Unicode NFC + prototype-pollution guards, secondary request inspection middleware, security headers (CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, COOP/CORP), strict CORS allowlist, trusted-proxy IP resolution, brute-force lockout, passkey sign-in, session-bound passkey verification (`requireStepUp()`), and honeypot traps.
  - **AEGIS Command Centre**: Real-time SSE security telemetry, SHA-256 hash-chained `security_events` with tamper detection, consistent `Secure`/`Elevated`/`Under Attack`/`Degraded` state machine, auto-block with never-block allowlist, Fraud Detections, live Security Posture & Scan Reports, Dependencies, Runtime Versions, Service Status, downloadable PDF security reports, and a **Super-Admin-only Staff Activity Audit Trail** (logins, last seen, active session revocation, and full action history).
  - **Generate report** opens a one-time export. Select a frequency to set the default calendar window or choose an inclusive date range in West Africa Time. Weeks start on Monday. The PDF counts distinct events first detected, fraud flags raised and scans completed during that window through generation. Current posture, service checks and event statuses are labelled separately.
  - **Download PDF** is available to AEGIS viewers. **Download + Email** also requires management access and recent passkey verification. Confirm the active administrators in the dialog. Each receives a separate email with the same PDF. Test mode and dry runs do not record external delivery. Review failures before retrying. Frequency does not schedule future mail.
  - The shared QFL template lives in `src/lib/aegis-report-pdf.ts`. The report API never accepts arbitrary addresses and retrieves the recipient list only for managers.

---

## Verification & Scripts

```bash
pnpm typecheck      # Strict TypeScript check (tsc --noEmit)
pnpm test           # Full Acceptance (A01–A18), Search/AI, HTTP RBAC & Security/AEGIS suites
pnpm build          # Production Next.js 15 build
pnpm email:preview  # Offline email gallery and synthetic test messages
pnpm db:migrate     # Apply drizzle/*.sql migrations
pnpm db:import      # Idempotent 64-profile catalogue sync (0 auto-published)
pnpm db:seed:demo   # Reset/seed demo staff, open roles, POS campaigns & synthetic candidates
pnpm db:seed:aegis  # Dev-only: seed synthetic AEGIS security events, blocks & initial scan
```

### Careers email previews

Run `pnpm email:preview` and open `.local-data/email-preview/index.html` in a browser. Choose the message, standard or test edition, theme, width and format. The fallback theme shows the backed logo for clients without colour-scheme support. The gallery includes standalone HTML and text files alongside the index. Test JSON files go to `.local-data/mail-sink/samples/`. This command uses fictional fixtures and reserved addresses. It does not connect to Resend or the database, even when live credentials are configured.

| Delivery path | Messages |
| --- | --- |
| Submission receipts | Application received, interest registered, duplicate submission |
| Recruiter actions | Shortlist update, interview invitation, rejection notice, funded POS invitation, reference request |
| Privacy and security | Privacy verification, staff email verification, AEGIS security alert |
| Staff lifecycle | Invitation, reset instructions, password changed, passkey registered or removed, emergency recovery |
| Defined without an active sender | Worker alert, legacy AEGIS email step-up code |
| Gallery only | Offer, hired, offer declined, withdrawn, practical assessment, interview rescheduled, interview cancelled, delivery check |

The shared layout and production messages live in `src/lib/email-layout.ts` and `src/lib/email-templates.ts`. Keep examples in `scripts/email-samples.ts`. Before live delivery, use a verified Resend sender and set `APP_ORIGIN` to the public HTTPS origin serving the careers site and its three lockup PNGs under `/brand/`.

## Operational Recovery & Rollback Notes

- **Failed/Dead-Letter Outbox Jobs**: Inspect `/admin/pipeline` (Admin/Recruiter) and click **Replay** on individual failed jobs or **Process Due Jobs** after restoring email/AI credentials. Outbox idempotency keys (`operation_key`) and email `delivery_key` prevent duplicate sends.
- **Database Rollback**: Because migrations in `drizzle/` are additive and tracked in `_migrations`, always take a Neon branch snapshot before applying new schema releases. Application code deploys on Vercel can be rolled back instantaneously to the prior deployment while retaining compatible additive schema columns.
