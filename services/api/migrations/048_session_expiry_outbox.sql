-- Reconcile absolute terminal Redis expirations from durable PostgreSQL state.
CREATE TABLE session_expiry_outbox (
  session_id text NOT NULL,
  terminal_event_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, terminal_event_id),
  FOREIGN KEY (session_id, terminal_event_id)
    REFERENCES session_outcomes (session_id, terminal_event_id) ON DELETE RESTRICT
);

CREATE INDEX session_expiry_outbox_pending
  ON session_expiry_outbox (created_at, session_id)
  WHERE applied_at IS NULL;

INSERT INTO session_expiry_outbox (session_id, terminal_event_id, expires_at)
SELECT session_id, terminal_event_id, occurred_at + interval '20 minutes'
FROM session_outcomes
ON CONFLICT (session_id, terminal_event_id) DO NOTHING;
