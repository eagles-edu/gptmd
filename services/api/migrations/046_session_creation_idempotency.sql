ALTER TABLE app_sessions
  ADD COLUMN creation_idempotency_key_hash text,
  ADD COLUMN creation_request_hash text,
  ADD CONSTRAINT app_sessions_creation_idempotency_hashes_check
    CHECK (
      (creation_idempotency_key_hash IS NULL AND creation_request_hash IS NULL)
      OR (
        creation_idempotency_key_hash ~ '^[a-f0-9]{64}$'
        AND creation_request_hash ~ '^[a-f0-9]{64}$'
      )
    );

CREATE UNIQUE INDEX app_sessions_creation_idempotency_owner_key
  ON app_sessions (tenant_id, subject_id, creation_idempotency_key_hash)
  WHERE creation_idempotency_key_hash IS NOT NULL;
