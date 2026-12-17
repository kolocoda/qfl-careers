-- Migration 0002: Universal Search + AI Intelligence Module + Token/Cost Ledger & Quota Hooks

-- ---------------------------------------------------------------------------
-- 1. Additive RBAC columns on users (with safe defaults)
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_use_intelligence BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_view_all_intelligence BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_manage_ai_models BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_view_all_ai_usage BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE users
SET
  can_view_all_intelligence = TRUE,
  can_manage_ai_models = TRUE,
  can_view_all_ai_usage = TRUE
WHERE role = 'admin';

-- ---------------------------------------------------------------------------
-- 2. Native PostgreSQL Full-Text Search GIN Indexes (PGlite + Neon Postgres)
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_fts_documents_extracted
  ON documents USING GIN (to_tsvector('english', COALESCE(extracted_text, '') || ' ' || COALESCE(original_filename, '')));

CREATE INDEX IF NOT EXISTS idx_fts_applications_search
  ON applications USING GIN (
    to_tsvector(
      'english',
      COALESCE(receipt_ref, '') || ' ' ||
      COALESCE(contact_snapshot->>'fullName', '') || ' ' ||
      COALESCE(contact_snapshot->>'email', '') || ' ' ||
      COALESCE(contact_snapshot->>'phone', '') || ' ' ||
      COALESCE(contact_snapshot->>'city', '') || ' ' ||
      COALESCE(short_note, '')
    )
  );

CREATE INDEX IF NOT EXISTS idx_fts_requisitions_search
  ON requisitions USING GIN (
    to_tsvector(
      'english',
      COALESCE(reference, '') || ' ' ||
      COALESCE(title, '') || ' ' ||
      COALESCE(department, '') || ' ' ||
      COALESCE(product_line, '')
    )
  );

CREATE INDEX IF NOT EXISTS idx_fts_role_profiles_search
  ON role_profiles USING GIN (
    to_tsvector(
      'english',
      COALESCE(source_id, '') || ' ' ||
      COALESCE(title, '') || ' ' ||
      COALESCE(department, '') || ' ' ||
      COALESCE(product_line, '') || ' ' ||
      COALESCE(batch_label, '')
    )
  );

-- ---------------------------------------------------------------------------
-- 3. Universal Search Per-User Recent History
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS search_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query TEXT NOT NULL,
  filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_search_history_user_created ON search_history(user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 4. AI Models Registry (Editable in Admin Settings — Zero Hardcoded Runtime Prices)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_models (
  id TEXT PRIMARY KEY,
  provider_model_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  input_price_per_1m_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  output_price_per_1m_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  context_window INTEGER NOT NULL DEFAULT 128000,
  max_output_tokens INTEGER NOT NULL DEFAULT 4096,
  is_title_model BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO ai_models (
  id, provider_model_id, display_name, description, enabled,
  input_price_per_1m_usd, output_price_per_1m_usd, context_window,
  max_output_tokens, is_title_model, sort_order
)
VALUES
  (
    'sol',
    'gpt-4o-mini',
    'Sol',
    'Fast, economical recruitment analyst for quick pipeline lookups, summaries, and screening checks.',
    TRUE,
    0.15,
    0.60,
    128000,
    4096,
    TRUE,
    1
  ),
  (
    'terra',
    'gpt-6',
    'Terra',
    'Deep-reasoning analyst for multi-stage diagnostics, custom reports, and executive hiring briefs.',
    TRUE,
    2.50,
    10.00,
    256000,
    8192,
    FALSE,
    2
  )
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. AI Conversations, Messages, Reports & Insights
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New conversation',
  model_id TEXT NOT NULL REFERENCES ai_models(id),
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  summary_text TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_updated
  ON ai_conversations(user_id, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES ai_conversations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  spec_json JSONB NOT NULL,
  snapshot_json JSONB NOT NULL,
  filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  data_as_of TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_reports_user_created ON ai_reports(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL, -- 'user' | 'assistant' | 'system'
  content TEXT NOT NULL,
  tool_calls_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  tool_results_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  attached_report_id TEXT REFERENCES ai_reports(id) ON DELETE SET NULL,
  model_id TEXT REFERENCES ai_models(id),
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created ON ai_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS ai_insights (
  id TEXT PRIMARY KEY,
  generated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  schedule_type TEXT NOT NULL DEFAULT 'on_demand', -- 'on_demand' | 'daily' | 'weekly'
  scope_summary TEXT NOT NULL DEFAULT 'scoped',
  summary_text TEXT NOT NULL,
  insights_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_insights_created ON ai_insights(created_at DESC);

-- ---------------------------------------------------------------------------
-- 6. AI Tool Audit Trail, Append-Only Usage Ledger & User Quotas
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_tool_calls (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES ai_conversations(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES ai_messages(id) ON DELETE SET NULL,
  tool_name TEXT NOT NULL,
  arguments_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  row_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok', -- 'ok' | 'error' | 'denied'
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_tool_calls_created ON ai_tool_calls(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_tool_calls_user ON ai_tool_calls(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_usage_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES ai_conversations(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES ai_messages(id) ON DELETE SET NULL,
  feature TEXT NOT NULL, -- 'chat' | 'report' | 'insight' | 'title' | 'search_assist'
  model_id TEXT NOT NULL,
  provider_model_id TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  input_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  output_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  openai_request_id TEXT,
  status TEXT NOT NULL DEFAULT 'success', -- 'success' | 'error' | 'aborted'
  latency_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_events_user_created ON ai_usage_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_events_created ON ai_usage_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_events_model ON ai_usage_events(model_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_user_limits (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  monthly_token_limit INTEGER,
  monthly_cost_limit_usd DOUBLE PRECISION,
  daily_token_limit INTEGER,
  allowed_models_json JSONB,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- 7. Safe Read-Only Analytics Views (No Secrets, No Password Hashes, No Deleted Apps)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_ai_requisitions AS
SELECT
  id, reference, title, department, product_line, location,
  work_arrangement, engagement, classification,
  headcount_target, headcount_filled, cycle, status,
  created_at, updated_at
FROM requisitions;

CREATE OR REPLACE VIEW v_ai_applications AS
SELECT
  id, posting_id, requisition_id, intake_type, receipt_ref,
  stage, effective_score, effective_tier, ai_opt_out,
  assigned_reviewer_id, first_reviewed_at, originating_interest_id,
  created_at, updated_at
FROM applications
WHERE deleted_at IS NULL;

CREATE OR REPLACE VIEW v_ai_role_profiles AS
SELECT
  id, source_id, batch, batch_label, classification, title,
  department, product_line, work_arrangement, engagement, review_status
FROM role_profiles;

-- Default AI Privacy & Retention System Settings
INSERT INTO system_settings (key, value)
VALUES
  ('ai_allow_pii_to_openai', 'false'::jsonb),
  ('ai_conversation_retention_days', '180'::jsonb),
  ('ai_insights_schedule', '"daily"'::jsonb)
ON CONFLICT (key) DO NOTHING;
