-- Migration 0006: Seed "6 Luna" (gpt-6-luna) AI model + AEGIS Autonomous AI Defense table

INSERT INTO ai_models (
  id,
  provider_model_id,
  display_name,
  description,
  enabled,
  input_price_per_1m_usd,
  output_price_per_1m_usd,
  context_window,
  max_output_tokens,
  is_title_model,
  sort_order
)
VALUES (
  'luna',
  'gpt-6-luna',
  '6 Luna',
  'Fast high-reasoning model used for AEGIS autonomous threat defense and real-time platform intelligence.',
  TRUE,
  1.25,
  5.00,
  200000,
  8192,
  FALSE,
  3
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS aegis_ai_defenses (
  id TEXT PRIMARY KEY,
  event_id TEXT REFERENCES security_events(id) ON DELETE SET NULL,
  ip TEXT NOT NULL,
  threat_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  model_id TEXT NOT NULL DEFAULT 'luna',
  provider_model_id TEXT NOT NULL DEFAULT 'gpt-6-luna',
  assessment TEXT NOT NULL,
  recommended_action TEXT NOT NULL, -- 'monitor' | 'rate_limit_tighten' | 'temp_block_15m' | 'temp_block_1h' | 'temp_block_24h' | 'escalate_admin'
  action_taken TEXT NOT NULL,
  auto_executed BOOLEAN NOT NULL DEFAULT FALSE,
  confidence INTEGER NOT NULL DEFAULT 0,
  reasoning TEXT NOT NULL,
  immediate_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed', -- 'completed' | 'fallback' | 'error'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_aegis_ai_defenses_created
  ON aegis_ai_defenses (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_aegis_ai_defenses_event
  ON aegis_ai_defenses (event_id);

INSERT INTO aegis_settings (key, value)
VALUES (
  'ai_autonomous_defense',
  '{"enabled":true,"modelId":"luna","autoBlockConfidenceMin":80}'::jsonb
)
ON CONFLICT (key) DO NOTHING;
