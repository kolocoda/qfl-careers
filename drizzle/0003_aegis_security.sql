-- 0003_aegis_security.sql
-- Phase 1–6 Security Hardening, AEGIS Command Centre, Step-Up Auth, PDF CDR & Staff Activity Audit Trail

-- 1. Extend existing tables
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS can_view_aegis BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS can_manage_aegis BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS failed_login_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

UPDATE users
SET can_view_aegis = TRUE, can_manage_aegis = TRUE
WHERE role = 'admin';

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS ip_address TEXT,
  ADD COLUMN IF NOT EXISTS user_agent TEXT,
  ADD COLUMN IF NOT EXISTS stepup_verified_until TIMESTAMPTZ;

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS quarantine_storage_key TEXT,
  ADD COLUMN IF NOT EXISTS cdr_applied BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS av_engine TEXT,
  ADD COLUMN IF NOT EXISTS page_count INTEGER;

ALTER TABLE audit_log
  ADD COLUMN IF NOT EXISTS ip_address TEXT,
  ADD COLUMN IF NOT EXISTS user_agent TEXT,
  ADD COLUMN IF NOT EXISTS prev_hash TEXT,
  ADD COLUMN IF NOT EXISTS hash TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_actor_created ON audit_log (actor_id, created_at DESC);

-- 2. Security Events (append-only, SHA-256 hash-chained cyberattack telemetry)
CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  severity TEXT NOT NULL, -- 'low' | 'medium' | 'high' | 'critical'
  ip TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  session_id TEXT,
  user_agent TEXT,
  method TEXT,
  path TEXT,
  matched_rule TEXT,
  payload_excerpt TEXT,
  geo JSONB,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'acknowledged' | 'resolved' | 'false_positive' | 'blocked'
  count INTEGER NOT NULL DEFAULT 1,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  handled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  notes TEXT,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sec_events_last_seen ON security_events (last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_sec_events_status_sev ON security_events (status, severity, last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_sec_events_ip_type ON security_events (ip, type, last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_sec_events_type ON security_events (type, last_seen DESC);

-- 3. Blocked IPs & Allowlist
CREATE TABLE IF NOT EXISTS blocked_ips (
  id TEXT PRIMARY KEY,
  ip_or_cidr TEXT NOT NULL,
  reason TEXT NOT NULL,
  source_event_id TEXT REFERENCES security_events(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT 'auto',
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'expired' | 'unblocked'
  unblocked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  unblocked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blocked_ips_active ON blocked_ips (status, ip_or_cidr);
CREATE INDEX IF NOT EXISTS idx_blocked_ips_expires ON blocked_ips (expires_at);

CREATE TABLE IF NOT EXISTS ip_allowlist (
  id TEXT PRIMARY KEY,
  ip_or_cidr TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO ip_allowlist (id, ip_or_cidr, label, created_by)
VALUES
  ('allow_loopback_v4', '127.0.0.1', 'Localhost IPv4 health checks', 'system'),
  ('allow_loopback_v6', '::1', 'Localhost IPv6 health checks', 'system')
ON CONFLICT (ip_or_cidr) DO NOTHING;

-- 4. Security Scans, Findings & Dependency Audit
CREATE TABLE IF NOT EXISTS security_scans (
  id TEXT PRIMARY KEY,
  trigger_type TEXT NOT NULL DEFAULT 'manual', -- 'manual' | 'scheduled' | 'startup'
  status TEXT NOT NULL DEFAULT 'pass', -- 'pass' | 'warn' | 'fail'
  posture_score INTEGER NOT NULL DEFAULT 100,
  summary TEXT NOT NULL,
  critical_count INTEGER NOT NULL DEFAULT 0,
  high_count INTEGER NOT NULL DEFAULT 0,
  medium_count INTEGER NOT NULL DEFAULT 0,
  low_count INTEGER NOT NULL DEFAULT 0,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  triggered_by TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_security_scans_started ON security_scans (started_at DESC);

CREATE TABLE IF NOT EXISTS scan_findings (
  id TEXT PRIMARY KEY,
  scan_id TEXT NOT NULL REFERENCES security_scans(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL, -- 'low' | 'medium' | 'high' | 'critical' | 'info'
  status TEXT NOT NULL DEFAULT 'warn', -- 'pass' | 'warn' | 'fail'
  remediation TEXT NOT NULL,
  evidence TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scan_findings_scan ON scan_findings (scan_id);

CREATE TABLE IF NOT EXISTS dependency_findings (
  id TEXT PRIMARY KEY,
  scan_id TEXT REFERENCES security_scans(id) ON DELETE CASCADE,
  package_name TEXT NOT NULL,
  current_version TEXT NOT NULL,
  vulnerability_title TEXT NOT NULL,
  advisory_id TEXT,
  severity TEXT NOT NULL, -- 'low' | 'moderate' | 'high' | 'critical'
  fixed_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dep_findings_scan ON dependency_findings (scan_id, severity);

-- 5. Service Health Checks
CREATE TABLE IF NOT EXISTS service_health_checks (
  id TEXT PRIMARY KEY,
  service_name TEXT NOT NULL, -- 'database' | 'queue' | 'av_scanner' | 'storage' | 'mail_provider' | 'api'
  status TEXT NOT NULL, -- 'healthy' | 'degraded' | 'down'
  latency_ms INTEGER NOT NULL DEFAULT 0,
  details TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_health_name_checked ON service_health_checks (service_name, checked_at DESC);

-- 6. Fraud Detections
CREATE TABLE IF NOT EXISTS fraud_flags (
  id TEXT PRIMARY KEY,
  application_id TEXT REFERENCES applications(id) ON DELETE CASCADE,
  flag_type TEXT NOT NULL, -- 'duplicate_identity' | 'disposable_email' | 'mass_submission' | 'impossible_data' | 'bot_timing' | 'malicious_upload_pattern' | 'honeypot_triggered'
  severity TEXT NOT NULL DEFAULT 'medium',
  reason TEXT NOT NULL,
  evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'confirmed_fraud' | 'dismissed'
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fraud_flags_status_created ON fraud_flags (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_app ON fraud_flags (application_id);

-- 7. Step-Up OTP Challenges (Single-use, SHA-256 hashed, bound to user & session)
CREATE TABLE IF NOT EXISTS stepup_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  elevated_until TIMESTAMPTZ,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stepup_user_session ON stepup_challenges (user_id, session_id, created_at DESC);

-- 8. AEGIS Settings & Reports
CREATE TABLE IF NOT EXISTS aegis_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO aegis_settings (key, value)
VALUES
  ('auto_block_enabled', 'true'::jsonb),
  ('auto_block_threshold_5m', '5'::jsonb),
  ('auto_block_base_minutes', '30'::jsonb),
  ('event_retention_days', '365'::jsonb),
  ('false_positive_allowlist', '[]'::jsonb),
  ('alert_webhook_url', '""'::jsonb),
  ('alert_email_enabled', 'true'::jsonb),
  ('weekly_report_enabled', 'true'::jsonb),
  ('last_weekly_report_sent_at', 'null'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS aegis_reports (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL DEFAULT 'on_demand', -- 'on_demand' | 'weekly_auto'
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  generated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_aegis_reports_created ON aegis_reports (created_at DESC);
