ALTER TABLE users ADD COLUMN IF NOT EXISTS temporary_password_until timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS setup_token_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS setup_expires_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS users_setup_token ON users (setup_token_hash);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS passkey_id text;

CREATE TABLE IF NOT EXISTS staff_passkeys (
  id text PRIMARY KEY,
  user_id text NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  public_key text NOT NULL,
  counter bigint NOT NULL,
  recovery_hashes jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS passkey_challenges (
  token_hash text PRIMARY KEY,
  challenge text NOT NULL,
  purpose text NOT NULL,
  binding text,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS passkey_challenge_expiry ON passkey_challenges (expires_at);

-- Sessions established before the rollout have no passkey proof.
UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL AND passkey_id IS NULL;
