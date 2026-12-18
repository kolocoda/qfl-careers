-- Non-destructive applicant disqualification / reapply blocks (per job offer or platform-wide)
CREATE TABLE IF NOT EXISTS applicant_reapply_blocks (
  id TEXT PRIMARY KEY,
  email_normalised TEXT NOT NULL,
  phone_normalised TEXT,
  scope TEXT NOT NULL DEFAULT 'posting', -- 'posting' | 'global'
  posting_id TEXT REFERENCES postings(id) ON DELETE SET NULL,
  requisition_id TEXT REFERENCES requisitions(id) ON DELETE SET NULL,
  source_application_id TEXT REFERENCES applications(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  blocked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  blocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lifted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  lifted_at TIMESTAMPTZ,
  lift_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_reapply_blocks_email
  ON applicant_reapply_blocks (email_normalised, lifted_at);

CREATE INDEX IF NOT EXISTS idx_reapply_blocks_posting
  ON applicant_reapply_blocks (posting_id, lifted_at);

CREATE INDEX IF NOT EXISTS idx_reapply_blocks_source_app
  ON applicant_reapply_blocks (source_application_id);
