-- Apenas chaves opacas, contadores e desafios de curta duração. Acesso exclusivo do worker.
CREATE TABLE IF NOT EXISTS telegram_ephemeral (
  key_hash text PRIMARY KEY,
  value_hash text NOT NULL,
  hits integer NOT NULL DEFAULT 1,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_ephemeral_expiry_idx ON telegram_ephemeral (expires_at);
ALTER TABLE telegram_ephemeral ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_ephemeral FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE telegram_ephemeral FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tv_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE telegram_ephemeral TO tv_worker;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sent_notifications_unclaimed_idx
  ON sent_notifications (created_at, id) WHERE delivery_status = 'queued' AND next_attempt_at IS NULL;
