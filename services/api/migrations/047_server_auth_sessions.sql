-- Opaque, short-lived browser sessions for the same-origin Express API boundary.
CREATE TABLE IF NOT EXISTS gptmd_auth_sessions (
  session_token_hash text PRIMARY KEY CHECK (session_token_hash ~ '^[0-9a-f]{64}$'),
  csrf_token_hash text NOT NULL CHECK (csrf_token_hash ~ '^[0-9a-f]{64}$'),
  subject_id text NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 200),
  tenant_id text CHECK (tenant_id IS NULL OR length(tenant_id) BETWEEN 1 AND 200),
  email text CHECK (email IS NULL OR length(email) <= 254),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS gptmd_auth_sessions_expiry
  ON gptmd_auth_sessions (expires_at)
  WHERE revoked_at IS NULL;
