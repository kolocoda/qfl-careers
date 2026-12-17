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

### Demo Staff Accounts (Seeded by `pnpm db:seed:demo`)

| Role | Email | Password | Scope & Permissions |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@quantumforgelabs.com` | `QflAdmin2026!` | Full access: publish, decide, export CSV, view CVs, approve rubrics, settings, staff RBAC, NDPA erasure |
| **Recruiter** | `recruiter@quantumforgelabs.com` | `QflRecruit2026!` | All requisitions: publish, decide, export CSV, view CVs, communications log, pipeline replay |
| **Hiring Manager** | `hiring@quantumforgelabs.com` | `QflHiring2026!` | Scoped to assigned requisitions: decide, view CVs, approve rubrics |
| **Reviewer** | `reviewer@quantumforgelabs.com` | `QflReview2026!` | Scoped to assigned requisitions: read-only review (`canViewCv: true` on assigned role, cannot decide or export) |

> **Important (Local PGlite Lock)**: Because local file-backed PGlite (`.local-data/pglite`) holds a single-process file lock, stop `pnpm dev` / `pnpm start` before running CLI scripts (`pnpm db:migrate`, `pnpm db:import`, `pnpm db:seed:demo`). Automated tests (`pnpm test`) run in isolated in-memory PGlite (`pglite://memory`) and never touch `.local-data`.

---

## Connecting Neon Postgres (Drop-In Production Cutover)

Zero application code changes are required to switch from local PGlite to **Neon Postgres**:

1. Create a Neon PostgreSQL database and copy the **pooled** connection string (`postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require`).
2. Set `DATABASE_URL` in `.env.local` (locally) or Vercel Environment Variables:
   ```bash
   DATABASE_URL="postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require"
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
| `DATABASE_URL` | Yes | Neon Postgres `postgresql://...?sslmode=require` URL |
| `APP_ORIGIN` | Yes | Canonical public origin (e.g. `https://careers.quantumforgelabs.com`) |
| `APP_ENV` | Yes | `production` or `preview` (`preview` enforces `Disallow: /` in `robots.txt` and forces test mail sink) |
| `CORPORATE_SITE_URL` | Optional | Optional backlink to main corporate site; leave empty for 100% standalone operation |
| `INTERNAL_WORKER_SECRET` | Yes | Bearer secret for `POST /api/v1/internal/worker` (fails closed in prod/preview if unset) |
| `EMAIL_WEBHOOK_SECRET` | Yes | HMAC-SHA256 secret for `POST /api/v1/webhooks/email` (fails closed in prod/preview if unset) |
| `RESEND_API_KEY` | Prod email | Enables live Resend email delivery; when unset or in `preview`, emails write to `.local-data/mail-sink/` |
| `EMAIL_FROM` / `EMAIL_REPLY_TO` | Yes | Verified sender domain & recruitment support address |
| `BLOB_READ_WRITE_TOKEN` | Prod storage | Enables Vercel Blob storage for CVs; when unset, uses private local disk (`.local-data/private-storage/`) |
| `SKIP_RUNTIME_MIGRATIONS` | Recommended | Set `"true"` in Vercel after running `pnpm db:migrate` in CI |
| `OPENAI_API_KEY` | Intelligence AI | Server-side OpenAI API key for **Sol** & **Terra** streaming chat (never exposed to browser) |
| `OPENAI_BASE_URL` | Optional | OpenAI-compatible base URL (defaults to `https://api.openai.com/v1`) |
| `AI_ENFORCE_LIMITS` | Optional (`false`) | Set `"true"` to enforce hard per-user token/cost quotas configured in `ai_user_limits` |
| `AI_MAX_OUTPUT_TOKENS` | Optional (`4096`) | Maximum output tokens per AI request |
| `AI_RATE_LIMIT_PER_MIN` | Optional (`20`) | Per-user AI requests-per-minute rate limit |
| `AI_CONVERSATION_RETENTION_DAYS` | Optional (`180`) | Default retention period for persisted Intelligence chats |

### Background Outbox Worker (Vercel Cron)
Schedule a 1-minute cron calling:
```http
POST /api/v1/internal/worker
Authorization: Bearer <INTERNAL_WORKER_SECRET>
```
The worker uses PostgreSQL `FOR UPDATE SKIP LOCKED` + lease-token fencing (`lease_token`) so overlapping invocations never double-claim jobs or commit stale writes after lease expiry.

---

## Architecture & PRD Compliance Summary

- **64-Profile Catalogue (`QFL-001`..`QFL-064`)**:
  - **54** direct employment roles (`NGN`), **2** expatriate leadership roles (`QFL-001`, `QFL-002`, `USD` + housing/flights/health/work-permit terms), **7** proposed POS talent-pool interest campaigns (`QFL-058`..`QFL-064`), and **1** internal contracted service (`QFL-057` Security Guard Services — blocked from employee requisitions, CV intake, AI scoring, `JobPosting` JSON-LD, and headcount).
  - Idempotent importer (`pnpm db:import` or `/admin/catalogue`) never auto-publishes openings and flags local-edit conflicts for explicit resolution.
- **Public Candidate Portal**:
  - `/` (standalone careers landing page with local industrial photography), `/jobs` (live WAT-windowed roles + separate POS Interest tab), `/jobs/[slug]` (structured JD, compensation transparency, `JobPosting` JSON-LD ONLY on open employment roles), `/jobs/[slug]/apply` & `/jobs/[slug]/interest` (3-step intake with private CV upload, AI opt-out, stale-version 409 recovery, neutral idempotent receipt), `/received` (sessionStorage-only receipt, zero PII in URL), `/hiring-process`, `/privacy` (NDPA 2023 notice + explicit POST-verified rights request), and `/reference/[token]` (read-only GET + atomic single-use POST).
- **Universal Search (`Cmd/Ctrl+K`, `/`, `/admin/search`, `/search`)**:
  - Anchored in the top bar across every authenticated admin page with instant 200ms debounced grouped results (**Quick Menu**, **Applicants**, **CVs**, **Job Openings / Requisitions**, **Catalogue Profiles**, **POS Interest**), matched-text highlighting, keyboard navigation (`↑`/`↓`, `Enter`, `Tab`, `Esc`), per-user recent search history (last 10), and a shareable `/admin/search` full results page backed by PostgreSQL GIN `to_tsvector` full-text indexes and strict per-requisition + `canViewCv` RBAC scoping.
- **AI Intelligence Module (`/admin/intelligence`, `/intelligence`)**:
  - ChatGPT-style analyst workspace exposing **Sol** and **Terra** (configured in the `ai_models` table with Admin-editable OpenAI provider model IDs and per-1M token USD pricing in **Settings & Privacy**).
  - Read-only, Zod-validated, RBAC-scoped tool calling (`search_applicants`, `get_application_stats`, `get_pipeline_funnel`, `list_requisitions`, `get_requisition_detail`, `search_cvs`, `get_catalogue_stats`, `get_pos_interest_stats`, `get_communications_stats`, `get_audit_events`, `create_report`) with collapsible **"How I got this"** citations, prompt-injection data boundaries, default PII redaction (`ai_allow_pii_to_openai=false`), and full `ai_tool_calls` audit logs in **Pipeline & Audit**.
  - On-demand & scheduled **Platform Insights** plus on-the-fly **AI Report Builder** (`ai_reports` with immutable data snapshots, inline & full-page `/admin/reports/[id]` charts/tables, re-run, CSV export, print/PDF, and **Reports → AI-generated** library).
  - Append-only **`ai_usage_events`** token & point-in-time USD cost ledger, **AI Usage & Cost** admin dashboard with CSV export, and **`checkUsageAllowance()`** quota hooks (`ai_user_limits`, 80%/100% warnings, flip `AI_ENFORCE_LIMITS=true` to enforce).
- **Staff Recruitment Workspace (`/admin`)**:
  - `/admin`, `/admin/catalogue`, `/admin/jobs` (3-gate approvals + versioned questions + weighted rubric approval), `/admin/applications` (scoped inbox, attention tabs, bulk actions with unreviewed-rejection guard, formula-safe CSV export), `/admin/applications/[id]` (split-pane CV viewer, AI rubric evidence/excerpts, human override, stage workflow with atomic headcount lock, explicit preview-and-confirm candidate emails, claim checks, referee manager, notes & stage history), `/admin/interest` (POS queue + signed invite-to-apply), `/admin/communications` (token-redacted email log), `/admin/reports`, `/admin/pipeline` (outbox health, manual drain/replay, immutable audit log), and `/admin/settings` (Admin-only staff RBAC, system guardrails, NDPA erasure).
- **AI Screening & Human Control**:
  - Exact integer-weighted rubric math (`round(sum(weight * rating) / 4)`), verbatim whitespace-normalized excerpt verification against redacted text, automatic `needs_review` fallback on unreadable CVs or unverified quotes, prompt-injection flagging without score penalty, strict `ai_opt_out` enforcement, and human overrides preserved across reruns.
  - AI never changes stage, never rejects, and never sends candidate emails.
- **NDPA 2023 Privacy & Security**:
  - Race-safe `executeAuthorisedPrivacyDeletion` locks `applications FOR UPDATE`, scrubs all PII/answers/evaluations/documents, cancels pending outbox jobs, enqueues `purge_storage_object`, and is backed by PostgreSQL trigger `prevent_write_on_deleted_application()` blocking late writes.
- **AEGIS Security Command Centre (`/admin/aegis`, `/aegis`) & Platform Hardening** (see [`SECURITY.md`](./SECURITY.md)):
  - **PDF-Only Upload Pipeline**: Rejects DOCX and all non-PDFs, validates magic bytes (`%PDF-1.x`/`2.0` at offset 0) and `%%EOF`, blocks double extensions/polyglots/encryption/active PDF markers (`/JS`, `/JavaScript`, `/OpenAction`, `/Launch`, `/EmbeddedFile`, hex `#xx` escapes)/decompression bombs inside an isolated child-process sandbox, integrates fail-closed ClamAV (`CLAMAV_HOST`/`CLAMAV_REQUIRED`), and performs Content Disarm & Reconstruction (CDR).
  - **Defence-in-Depth & Step-Up Auth**: Strict Zod `.strict()` + Unicode NFC + prototype-pollution guards, secondary request inspection middleware, security headers (CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, COOP/CORP), strict CORS allowlist, trusted-proxy IP resolution, brute-force lockout, Admin MFA, single-use session-bound Step-Up OTP (`requireStepUp()`), and honeypot traps.
  - **AEGIS Command Centre**: Real-time SSE security telemetry, SHA-256 hash-chained `security_events` with tamper detection, consistent `Secure`/`Elevated`/`Under Attack`/`Degraded` state machine, auto-block with never-block allowlist, Fraud Detections, live Security Posture & Scan Reports, Dependencies, Runtime Versions, Service Status, downloadable PDF security reports, and a **Super-Admin-only Staff Activity Audit Trail** (logins, last seen, active session revocation, and full action history).

---

## Verification & Scripts

```bash
pnpm typecheck      # Strict TypeScript check (tsc --noEmit)
pnpm test           # Full Acceptance (A01–A18), Search/AI, HTTP RBAC & Security/AEGIS suites
pnpm build          # Production Next.js 15 build
pnpm db:migrate     # Apply drizzle/*.sql migrations
pnpm db:import      # Idempotent 64-profile catalogue sync (0 auto-published)
pnpm db:seed:demo   # Reset/seed demo staff, open roles, POS campaigns & synthetic candidates
pnpm db:seed:aegis  # Dev-only: seed synthetic AEGIS security events, blocks & initial scan
```

## Operational Recovery & Rollback Notes

- **Failed/Dead-Letter Outbox Jobs**: Inspect `/admin/pipeline` (Admin/Recruiter) and click **Replay** on individual failed jobs or **Process Due Jobs** after restoring email/AI credentials. Outbox idempotency keys (`operation_key`) and email `delivery_key` prevent duplicate sends.
- **Database Rollback**: Because migrations in `drizzle/` are additive and tracked in `_migrations`, always take a Neon branch snapshot before applying new schema releases. Application code deploys on Vercel can be rolled back instantaneously to the prior deployment while retaining compatible additive schema columns.

