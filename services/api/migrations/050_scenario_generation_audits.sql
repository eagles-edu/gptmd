CREATE TABLE session_scenario_generation_audits (
  audit_id uuid PRIMARY KEY,
  session_id text NOT NULL REFERENCES app_sessions (session_id) ON DELETE RESTRICT,
  generation_id_hash char(64) NOT NULL CHECK (generation_id_hash ~ '^[a-f0-9]{64}$'),
  response_id_hash char(64) CHECK (response_id_hash IS NULL OR response_id_hash ~ '^[a-f0-9]{64}$'),
  event_type text NOT NULL CHECK (event_type IN (
    'scenario_generation_failure',
    'scenario_generation_provider_usage_missing'
  )),
  failure_stage text CHECK (failure_stage IS NULL OR failure_stage IN (
    'conversation_create',
    'input_token_count',
    'token_reservation',
    'response_stream',
    'scenario_validation',
    'setup_validation'
  )),
  attempt_count smallint NOT NULL CHECK (attempt_count BETWEEN 1 AND 2),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (event_type = 'scenario_generation_failure' AND response_id_hash IS NULL AND failure_stage IS NOT NULL)
    OR
    (event_type = 'scenario_generation_provider_usage_missing' AND response_id_hash IS NOT NULL AND failure_stage IS NULL)
  )
);

CREATE INDEX session_scenario_generation_audits_by_session_time
  ON session_scenario_generation_audits (session_id, occurred_at);

CREATE TRIGGER session_scenario_generation_audits_are_append_only
  BEFORE UPDATE OR DELETE ON session_scenario_generation_audits
  FOR EACH ROW EXECUTE FUNCTION reject_durable_history_mutation();
