CREATE TABLE IF NOT EXISTS telegram_alert_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  telegram_link_id bigint NOT NULL,
  preferences jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (telegram_link_id, owner_id) REFERENCES telegram_links (id, owner_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS telegram_alert_drafts_link_idx ON telegram_alert_drafts (telegram_link_id, owner_id, expires_at);
CREATE INDEX IF NOT EXISTS telegram_alert_drafts_expiry_idx ON telegram_alert_drafts (expires_at);
-- A revoked chat remains owned until it is erased, so /esquecer can reach its data.
CREATE UNIQUE INDEX IF NOT EXISTS telegram_links_known_chat_uidx ON telegram_links (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

ALTER TABLE telegram_alert_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_alert_drafts FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = current_schema()
      AND tablename = 'telegram_alert_drafts'
      AND policyname = 'telegram_alert_drafts_owner_isolation'
  ) THEN
    CREATE POLICY telegram_alert_drafts_owner_isolation ON telegram_alert_drafts FOR ALL
      USING (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid))
      WITH CHECK (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid));
  END IF;
END $$;
