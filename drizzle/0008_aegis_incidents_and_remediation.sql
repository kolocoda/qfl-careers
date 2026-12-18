-- Migration 0008: AEGIS Security Incidents, Hash-Chained Remediation Actions, Notification Tracking & System Bot

CREATE TABLE IF NOT EXISTS security_incidents (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  primary_event_id TEXT REFERENCES security_events(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'contained' | 'resolved_auto' | 'needs_manual' | 'resolved_manual' | 'false_positive'
  outcome TEXT NOT NULL DEFAULT 'unknown', -- 'attempt_blocked' | 'attempt_may_have_succeeded' | 'unknown'
  auto_remediation_status TEXT NOT NULL DEFAULT 'none', -- 'none' | 'in_progress' | 'completed' | 'partial' | 'failed'
  source_ip TEXT NOT NULL,
  source_country TEXT,
  target_method TEXT,
  target_path TEXT,
  target_account_masked TEXT,
  matched_rule TEXT,
  payload_excerpt TEXT,
  affected_assets JSONB NOT NULL DEFAULT '[]'::jsonb,
  event_count INTEGER NOT NULL DEFAULT 1,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  t1_notified_at TIMESTAMPTZ,
  t2_notified_at TIMESTAMPTZ,
  t3_notified_at TIMESTAMPTZ,
  t4_digest_notified_at TIMESTAMPTZ,
  last_notified_at TIMESTAMPTZ,
  ai_summary TEXT,
  verification_summary TEXT,
  handled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sec_incidents_ip_type ON security_incidents (source_ip, type, last_seen);
CREATE INDEX IF NOT EXISTS idx_sec_incidents_status_sev ON security_incidents (status, severity, last_seen);
CREATE INDEX IF NOT EXISTS idx_sec_incidents_created ON security_incidents (created_at);

CREATE TABLE IF NOT EXISTS security_remediation_actions (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES security_incidents(id) ON DELETE CASCADE,
  event_id TEXT REFERENCES security_events(id) ON DELETE SET NULL,
  action_type TEXT NOT NULL,
  risk_tier TEXT NOT NULL DEFAULT 'low', -- 'low' | 'medium'
  target TEXT NOT NULL,
  parameters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'executed', -- 'executed' | 'proposed' | 'failed' | 'skipped' | 'rolled_back'
  result_detail TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_note TEXT,
  reversible BOOLEAN NOT NULL DEFAULT TRUE,
  rollback_instructions TEXT,
  rolled_back_at TIMESTAMPTZ,
  rolled_back_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  executed_by TEXT NOT NULL DEFAULT 'AEGIS AI Responder',
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sec_remediation_incident ON security_remediation_actions (incident_id, executed_at);
CREATE INDEX IF NOT EXISTS idx_sec_remediation_executed ON security_remediation_actions (executed_at);

-- Extend email_messages for AEGIS incident notification tracking & security headers (reusing single email stack)
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS incident_id TEXT REFERENCES security_incidents(id) ON DELETE SET NULL;
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS recipient_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE email_messages ADD COLUMN IF NOT EXISTS headers_json JSONB;

CREATE INDEX IF NOT EXISTS idx_email_messages_incident ON email_messages (incident_id, created_at);
CREATE INDEX IF NOT EXISTS idx_email_messages_template ON email_messages (template_name, created_at);

-- Personal notification preferences for admins (T1 & T3 cannot be disabled; only T2 & T4 can be toggled)
ALTER TABLE users ADD COLUMN IF NOT EXISTS aegis_notify_t2_auto_resolved BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS aegis_notify_t4_digest BOOLEAN NOT NULL DEFAULT TRUE;

-- Dedicated non-login inactive System Bot user for autonomous AI usage attribution
INSERT INTO users (
  id, email, name, role, password_hash,
  can_publish, can_decide, can_export, can_view_cv, can_approve_rubric,
  all_requisitions_access, can_use_intelligence, can_view_all_intelligence,
  can_manage_ai_models, can_view_all_ai_usage, can_view_aegis, can_manage_aegis,
  mfa_required, is_active, created_at, updated_at
) VALUES (
  'system_bot',
  'system-bot@internal.quantumforgelabs.com',
  'System Bot',
  'system',
  'disabled$non_login_system_account',
  false, false, false, false, false,
  false, false, false,
  false, false, false, false,
  false, false, NOW(), NOW()
) ON CONFLICT (id) DO NOTHING;

-- Seed default AEGIS Auto-Responder & Notification Settings
INSERT INTO aegis_settings (key, value, updated_at)
VALUES (
  'aegis_auto_responder',
  '{"autonomyMode":"auto_low_risk","killSwitch":false,"hourlyActionCap":20,"enabledActions":{"temp_ip_block":true,"tighten_rate_limit":true,"revoke_session":true,"quarantine_upload":true,"temp_form_challenge":true,"temp_account_lock":false,"force_password_reset_and_revoke":false,"suspend_export_capability":false}}'::jsonb,
  NOW()
) ON CONFLICT (key) DO NOTHING;

INSERT INTO aegis_settings (key, value, updated_at)
VALUES (
  'aegis_notifications',
  '{"cooldownMinutes":15,"stormThresholdCount":5,"stormWindowMinutes":10,"extraEmails":[],"webhookUrl":"","enabledTemplates":{"aegis_critical_alert":true,"aegis_auto_resolved":true,"aegis_manual_action":true,"aegis_storm_digest":true}}'::jsonb,
  NOW()
) ON CONFLICT (key) DO NOTHING;
