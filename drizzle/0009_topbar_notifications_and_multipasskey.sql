-- 0009: Top-bar notifications read state, per-user recovery hashes, and multi-passkey support

ALTER TABLE users ADD COLUMN IF NOT EXISTS notifications_read_before TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_hashes JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Preserve existing admin recovery codes by migrating them from staff_passkeys onto users
UPDATE users u
SET recovery_hashes = sp.recovery_hashes
FROM staff_passkeys sp
WHERE sp.user_id = u.id
  AND jsonb_array_length(sp.recovery_hashes) > 0
  AND jsonb_array_length(u.recovery_hashes) = 0;

-- Drop single-user UNIQUE constraint on staff_passkeys(user_id) dynamically across Neon & PGlite
DO $$
DECLARE
  cname TEXT;
BEGIN
  SELECT conname INTO cname
  FROM pg_constraint
  WHERE conrelid = 'staff_passkeys'::regclass
    AND contype = 'u'
    AND array_length(conkey, 1) = 1
    AND conkey[1] = (
      SELECT attnum FROM pg_attribute
      WHERE attrelid = 'staff_passkeys'::regclass AND attname = 'user_id'
    );
  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE staff_passkeys DROP CONSTRAINT %I', cname);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_staff_passkeys_user_id ON staff_passkeys (user_id);
ALTER TABLE staff_passkeys ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT 'Security Passkey';
ALTER TABLE staff_passkeys ADD COLUMN IF NOT EXISTS transports JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE staff_passkeys ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS notification_reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_key TEXT NOT NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, notification_key)
);
CREATE INDEX IF NOT EXISTS idx_notification_reads_user_read ON notification_reads (user_id, read_at DESC);
CREATE INDEX IF NOT EXISTS idx_outbox_status_created ON outbox (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_created_active ON applications (created_at DESC) WHERE deleted_at IS NULL;
