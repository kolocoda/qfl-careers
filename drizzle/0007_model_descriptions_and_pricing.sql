-- Migration 0007: Accurate GPT-6.2 Sol, GPT-6.1 Terra, and GPT-6 Luna descriptions, pricing & context windows

UPDATE ai_models
SET
  display_name = '6.2 Sol',
  provider_model_id = 'gpt-6.2-sol',
  description = 'Most capable & deepest GPT-6 reasoning model for complex multi-step recruitment analysis, rubric audits, and executive reports ($2.00 / $10.00 per 1M tokens).',
  input_price_per_1m_usd = 2.00,
  output_price_per_1m_usd = 10.00,
  context_window = 1050000,
  max_output_tokens = 16384,
  is_title_model = false,
  sort_order = 1,
  updated_at = NOW()
WHERE id = 'sol';

UPDATE ai_models
SET
  display_name = '6.1 Terra',
  provider_model_id = 'gpt-6.1-terra',
  description = 'Balanced, fast GPT-6 workhorse optimized for visual reasoning, crisp executive writing, and everyday hiring pipeline workflows ($1.00 / $5.00 per 1M tokens).',
  input_price_per_1m_usd = 1.00,
  output_price_per_1m_usd = 5.00,
  context_window = 1050000,
  max_output_tokens = 16384,
  is_title_model = false,
  sort_order = 2,
  updated_at = NOW()
WHERE id = 'terra';

UPDATE ai_models
SET
  display_name = '6 Luna',
  provider_model_id = 'gpt-6-luna',
  description = 'Lightest, fastest & most economical GPT-6 model for rapid CV extraction, bulk summarization, chat titles, and real-time AEGIS defense ($0.10 / $0.50 per 1M tokens).',
  input_price_per_1m_usd = 0.10,
  output_price_per_1m_usd = 0.50,
  context_window = 1050000,
  max_output_tokens = 16384,
  is_title_model = true,
  sort_order = 3,
  updated_at = NOW()
WHERE id = 'luna';
