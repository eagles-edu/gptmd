ALTER TABLE session_turn_audits
  DROP CONSTRAINT session_turn_audits_event_type_check;

ALTER TABLE session_turn_audits
  ADD CONSTRAINT session_turn_audits_event_type_check CHECK (event_type IN (
    'patient_turn_model_failure',
    'patient_turn_validation_failure',
    'patient_turn_recovered_after_validation_retry',
    'patient_turn_lock_release_failure',
    'patient_turn_provider_usage_missing'
  ));
