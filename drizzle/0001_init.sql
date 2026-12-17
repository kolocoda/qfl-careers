-- QFL Careers Phase 1 Initial PostgreSQL Migration
-- Compatible with both embedded PGlite (local) and Neon Postgres (preview/production)

CREATE TABLE IF NOT EXISTS _migrations (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  can_publish BOOLEAN NOT NULL DEFAULT FALSE,
  can_decide BOOLEAN NOT NULL DEFAULT FALSE,
  can_export BOOLEAN NOT NULL DEFAULT FALSE,
  can_view_cv BOOLEAN NOT NULL DEFAULT TRUE,
  can_approve_rubric BOOLEAN NOT NULL DEFAULT FALSE,
  all_requisitions_access BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_required BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_code_hash TEXT,
  mfa_code_expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  invited_by TEXT,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  mfa_verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS role_profiles (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL UNIQUE,
  batch INTEGER NOT NULL,
  batch_label TEXT NOT NULL,
  source_pages TEXT NOT NULL,
  source_revision TEXT NOT NULL DEFAULT '2026-12-15',
  classification TEXT NOT NULL,
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  product_line TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'On-site at QFL''s Enugu office and factory',
  work_pattern TEXT NOT NULL DEFAULT 'Enugu-based, in person',
  work_arrangement TEXT NOT NULL DEFAULT 'on_site',
  reports_to TEXT NOT NULL,
  engagement TEXT NOT NULL,
  structured_jd JSONB NOT NULL,
  legacy_apply_note TEXT,
  import_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  private_import_notes TEXT,
  review_status TEXT NOT NULL DEFAULT 'reviewed',
  locally_edited BOOLEAN NOT NULL DEFAULT FALSE,
  pending_import_diff JSONB,
  content_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_role_profiles_classification ON role_profiles(classification);
CREATE INDEX IF NOT EXISTS idx_role_profiles_batch ON role_profiles(batch);

CREATE TABLE IF NOT EXISTS profile_versions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES role_profiles(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  source_revision TEXT NOT NULL,
  title TEXT NOT NULL,
  structured_jd JSONB NOT NULL,
  content_hash TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS requisitions (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  profile_id TEXT NOT NULL REFERENCES role_profiles(id),
  profile_version_id TEXT REFERENCES profile_versions(id),
  owner_id TEXT REFERENCES users(id),
  title TEXT NOT NULL,
  department TEXT NOT NULL,
  product_line TEXT NOT NULL,
  location TEXT NOT NULL,
  work_pattern TEXT NOT NULL,
  work_arrangement TEXT NOT NULL DEFAULT 'on_site',
  engagement TEXT NOT NULL,
  classification TEXT NOT NULL,
  headcount_target INTEGER NOT NULL DEFAULT 1,
  headcount_filled INTEGER NOT NULL DEFAULT 0,
  cycle TEXT NOT NULL DEFAULT '2026-Q4',
  budget_approval_ref TEXT,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_currency TEXT NOT NULL DEFAULT 'NGN',
  salary_period TEXT NOT NULL DEFAULT 'monthly',
  salary_basis TEXT NOT NULL DEFAULT 'gross',
  salary_negotiable BOOLEAN NOT NULL DEFAULT TRUE,
  salary_provisional BOOLEAN NOT NULL DEFAULT FALSE,
  approved_compensation_note TEXT,
  expatriate_terms TEXT,
  content_approved_by TEXT REFERENCES users(id),
  content_approved_at TIMESTAMPTZ,
  funding_approved_by TEXT REFERENCES users(id),
  funding_approved_at TIMESTAMPTZ,
  pay_approved_by TEXT REFERENCES users(id),
  pay_approved_at TIMESTAMPTZ,
  active_rubric_version_id TEXT,
  score_sorting_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'draft',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_headcount_bounds CHECK (headcount_filled >= 0 AND headcount_filled <= headcount_target),
  CONSTRAINT chk_headcount_positive CHECK (headcount_target >= 1)
);

CREATE TABLE IF NOT EXISTS requisition_assignments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requisition_id TEXT NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE,
  access_level TEXT NOT NULL DEFAULT 'reviewer',
  can_view_cv BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_user_requisition ON requisition_assignments(user_id, requisition_id);

CREATE TABLE IF NOT EXISTS postings (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES role_profiles(id),
  requisition_id TEXT REFERENCES requisitions(id),
  intake_type TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'draft',
  cycle TEXT NOT NULL DEFAULT '2026-Q4',
  opens_at TIMESTAMPTZ,
  closes_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  published_by TEXT REFERENCES users(id),
  content_approved_by TEXT REFERENCES users(id),
  content_approved_at TIMESTAMPTZ,
  current_version_id TEXT,
  linked_funded_requisition_id TEXT REFERENCES requisitions(id),
  withdrawal_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_postings_public_discovery ON postings(state, intake_type, opens_at, closes_at);
CREATE INDEX IF NOT EXISTS idx_postings_requisition ON postings(requisition_id);

CREATE TABLE IF NOT EXISTS posting_versions (
  id TEXT PRIMARY KEY,
  posting_id TEXT NOT NULL REFERENCES postings(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  public_content JSONB NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  posting_version_id TEXT NOT NULL REFERENCES posting_versions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  help_text TEXT,
  options JSONB,
  required BOOLEAN NOT NULL DEFAULT TRUE,
  max_length INTEGER DEFAULT 2500,
  min_val INTEGER,
  max_val INTEGER,
  private_grading_guidance TEXT,
  criterion_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_questions_posting_version ON questions(posting_version_id, position);

CREATE TABLE IF NOT EXISTS rubric_versions (
  id TEXT PRIMARY KEY,
  requisition_id TEXT NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  must_haves JSONB NOT NULL DEFAULT '[]'::jsonb,
  criteria JSONB NOT NULL,
  strong_fit_threshold INTEGER NOT NULL DEFAULT 80,
  potential_fit_threshold INTEGER NOT NULL DEFAULT 60,
  change_summary TEXT,
  created_by TEXT REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rubric_versions_req ON rubric_versions(requisition_id, version_number);

CREATE TABLE IF NOT EXISTS applicants (
  id TEXT PRIMARY KEY,
  normalised_email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  privacy_status TEXT NOT NULL DEFAULT 'active',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS submission_attempts (
  id TEXT PRIMARY KEY,
  posting_id TEXT NOT NULL REFERENCES postings(id),
  posting_version_id TEXT NOT NULL REFERENCES posting_versions(id),
  token_hash TEXT NOT NULL UNIQUE,
  idempotency_key TEXT,
  request_hash TEXT,
  attempt_ref TEXT NOT NULL UNIQUE,
  committed_application_id TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_attempt_idempotency ON submission_attempts(posting_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_attempts_expires ON submission_attempts(status, expires_at);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  applicant_id TEXT NOT NULL REFERENCES applicants(id),
  posting_id TEXT NOT NULL REFERENCES postings(id),
  posting_version_id TEXT NOT NULL REFERENCES posting_versions(id),
  requisition_id TEXT REFERENCES requisitions(id),
  cycle TEXT NOT NULL,
  intake_type TEXT NOT NULL,
  receipt_ref TEXT NOT NULL UNIQUE,
  contact_snapshot JSONB NOT NULL,
  availability JSONB NOT NULL,
  short_note TEXT NOT NULL,
  cover_letter TEXT,
  links JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_attribution JSONB NOT NULL DEFAULT '{}'::jsonb,
  stage TEXT NOT NULL DEFAULT 'new',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  assigned_reviewer_id TEXT REFERENCES users(id),
  originating_interest_id TEXT,
  ai_opt_out BOOLEAN NOT NULL DEFAULT FALSE,
  future_contact_consent BOOLEAN NOT NULL DEFAULT FALSE,
  provisional_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  notice_version TEXT NOT NULL,
  notice_accepted_at TIMESTAMPTZ NOT NULL,
  first_reviewed_by TEXT REFERENCES users(id),
  first_reviewed_at TIMESTAMPTZ,
  current_evaluation_id TEXT,
  effective_score INTEGER,
  effective_tier TEXT,
  override_score INTEGER,
  override_tier TEXT,
  flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_application_cycle
  ON applications(posting_id, cycle, intake_type, applicant_id)
  WHERE deleted_at IS NULL AND stage <> 'withdrawn';
CREATE INDEX IF NOT EXISTS idx_applications_posting_stage ON applications(posting_id, stage, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_requisition_stage ON applications(requisition_id, stage, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_intake_created ON applications(intake_type, created_at DESC);

CREATE TABLE IF NOT EXISTS answers (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id),
  question_prompt_snapshot TEXT NOT NULL,
  answer_value JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_answers_application ON answers(application_id);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES submission_attempts(id),
  application_id TEXT REFERENCES applications(id),
  storage_key TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  declared_mime TEXT NOT NULL,
  detected_mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  scan_status TEXT NOT NULL DEFAULT 'quarantined',
  scan_note TEXT,
  extracted_text TEXT,
  redacted_text TEXT,
  extraction_quality TEXT,
  parsed_profile JSONB,
  expires_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_documents_attempt ON documents(attempt_id);
CREATE INDEX IF NOT EXISTS idx_documents_application ON documents(application_id);

CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES documents(id),
  rubric_version_id TEXT REFERENCES rubric_versions(id),
  status TEXT NOT NULL,
  source_text_hash TEXT,
  redaction_version TEXT DEFAULT 'v1',
  must_have_results JSONB NOT NULL DEFAULT '[]'::jsonb,
  criterion_ratings JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_feedback JSONB NOT NULL DEFAULT '[]'::jsonb,
  computed_score INTEGER,
  tier TEXT,
  missing_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT,
  reviewer_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  prompt_injection_flag BOOLEAN NOT NULL DEFAULT FALSE,
  prompt_injection_note TEXT,
  model_name TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  cost_usd_cents INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_evaluations_application_created ON evaluations(application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS overrides (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  linked_evaluation_id TEXT REFERENCES evaluations(id),
  actor_id TEXT NOT NULL REFERENCES users(id),
  prior_score INTEGER,
  new_score INTEGER NOT NULL,
  prior_tier TEXT,
  new_tier TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_overrides_application ON overrides(application_id);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL DEFAULT 'review',
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notes_application ON notes(application_id);

CREATE TABLE IF NOT EXISTS stage_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  from_stage TEXT NOT NULL,
  to_stage TEXT NOT NULL,
  reason TEXT,
  recommendation TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stage_events_application ON stage_events(application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reference_requests (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  referee_name TEXT NOT NULL,
  referee_relationship TEXT NOT NULL,
  referee_email TEXT NOT NULL,
  referee_link TEXT,
  candidate_permission_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  token_hash TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'listed',
  sent_by TEXT REFERENCES users(id),
  sent_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  responded_at TIMESTAMPTZ,
  response JSONB,
  ai_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ref_requests_application ON reference_requests(application_id);
CREATE INDEX IF NOT EXISTS idx_ref_requests_token ON reference_requests(token_hash);

CREATE TABLE IF NOT EXISTS verification_findings (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  claim_type TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  status TEXT NOT NULL,
  source_url TEXT,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confidence TEXT NOT NULL DEFAULT 'low',
  evidence TEXT NOT NULL,
  rationale TEXT NOT NULL,
  human_reviewed_by TEXT REFERENCES users(id),
  human_reviewed_at TIMESTAMPTZ,
  dispute_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_verifications_application ON verification_findings(application_id);

CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  operation_key TEXT NOT NULL UNIQUE,
  topic TEXT NOT NULL,
  payload JSONB NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_until TIMESTAMPTZ,
  lease_token TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  last_error TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(status, due_at);

CREATE TABLE IF NOT EXISTS email_messages (
  id TEXT PRIMARY KEY,
  delivery_key TEXT NOT NULL UNIQUE,
  application_id TEXT REFERENCES applications(id),
  recipient_email TEXT NOT NULL,
  recipient_name TEXT,
  template_name TEXT NOT NULL,
  template_version TEXT NOT NULL DEFAULT '1.0',
  subject TEXT NOT NULL,
  html_body TEXT NOT NULL,
  text_body TEXT NOT NULL,
  variables JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued',
  provider_message_id TEXT,
  sent_by TEXT REFERENCES users(id),
  sent_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_messages_app ON email_messages(application_id);
CREATE INDEX IF NOT EXISTS idx_email_messages_recipient ON email_messages(recipient_email, status);

CREATE TABLE IF NOT EXISTS email_events (
  id TEXT PRIMARY KEY,
  email_message_id TEXT NOT NULL REFERENCES email_messages(id) ON DELETE CASCADE,
  provider_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_email_events_message ON email_events(email_message_id);

CREATE TABLE IF NOT EXISTS interest_invitations (
  id TEXT PRIMARY KEY,
  interest_application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  target_posting_id TEXT NOT NULL REFERENCES postings(id),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'sent',
  used_application_id TEXT REFERENCES applications(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_interest_target_invite
  ON interest_invitations(interest_application_id, target_posting_id);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  requester_name TEXT,
  application_ref TEXT,
  details TEXT NOT NULL,
  verification_token_hash TEXT UNIQUE,
  verified_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending_verification',
  owner_id TEXT REFERENCES users(id),
  completion_evidence TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by TEXT REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS telemetry_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  intake_type TEXT,
  posting_id TEXT,
  source TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_telemetry_type_created ON telemetry_events(event_type, created_at DESC);

-- A16 Hard Database Guard: prevent workers or mutations from writing derived data for deleted applications
CREATE OR REPLACE FUNCTION prevent_write_on_deleted_application()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM applications WHERE id = NEW.application_id AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Cannot write derived data for deleted application %', NEW.application_id
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_no_eval_on_deleted_app ON evaluations;
CREATE TRIGGER trg_no_eval_on_deleted_app
  BEFORE INSERT OR UPDATE ON evaluations
  FOR EACH ROW EXECUTE FUNCTION prevent_write_on_deleted_application();

DROP TRIGGER IF EXISTS trg_no_verify_on_deleted_app ON verification_findings;
CREATE TRIGGER trg_no_verify_on_deleted_app
  BEFORE INSERT OR UPDATE ON verification_findings
  FOR EACH ROW EXECUTE FUNCTION prevent_write_on_deleted_application();

DROP TRIGGER IF EXISTS trg_no_answer_on_deleted_app ON answers;
CREATE TRIGGER trg_no_answer_on_deleted_app
  BEFORE INSERT OR UPDATE ON answers
  FOR EACH ROW EXECUTE FUNCTION prevent_write_on_deleted_application();

