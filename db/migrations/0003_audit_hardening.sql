ALTER TABLE routes ADD COLUMN search_hits_since timestamptz;
ALTER TABLE sent_notifications
  ADD COLUMN delivery_attempts smallint NOT NULL DEFAULT 1 CHECK (delivery_attempts BETWEEN 1 AND 4),
  ADD COLUMN next_attempt_at timestamptz;
CREATE INDEX sent_notifications_retry_idx
  ON sent_notifications (next_attempt_at, id)
  WHERE delivery_status = 'queued' AND next_attempt_at IS NOT NULL;

-- The migration owner must be able to read all owners through FORCE ROW LEVEL SECURITY.
CREATE FUNCTION sync_alert_route_windows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET row_security = off
AS $$
DECLARE
  origins text[];
  destinations text[];
  affected_cabins text[];
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.is_active = NEW.is_active THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT OLD.is_active THEN RETURN NULL; END IF;
    origins := OLD.origin_iatas;
    destinations := OLD.destination_iatas;
    affected_cabins := OLD.cabins;
  ELSE
    IF TG_OP = 'INSERT' AND NOT NEW.is_active THEN RETURN NULL; END IF;
    origins := NEW.origin_iatas;
    destinations := NEW.destination_iatas;
    affected_cabins := NEW.cabins;
  END IF;

  -- Serialize updates for shared routes before reading the aggregate.
  EXECUTE format(
    'SELECT id FROM %I.routes WHERE origin_iata = ANY($1) AND destination_iata = ANY($2)
      AND cabin = ANY($3) ORDER BY origin_iata, destination_iata, cabin FOR UPDATE', TG_TABLE_SCHEMA
  ) USING origins, destinations, affected_cabins;
  EXECUTE format(
    'UPDATE %1$I.routes r SET (depart_from, depart_to) = (
       SELECT min(a.depart_from), max(a.depart_to) FROM %1$I.alert_rules a
        WHERE a.is_active AND a.origin_iatas @> ARRAY[r.origin_iata] AND a.destination_iatas @> ARRAY[r.destination_iata]
          AND r.cabin = ANY(a.cabins)
     ) WHERE r.origin_iata = ANY($1) AND r.destination_iata = ANY($2) AND r.cabin = ANY($3)', TG_TABLE_SCHEMA
  ) USING origins, destinations, affected_cabins;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION sync_alert_route_windows() FROM PUBLIC;

CREATE TRIGGER alert_rules_sync_route_windows
  AFTER INSERT OR DELETE OR UPDATE OF is_active ON alert_rules
  FOR EACH ROW EXECUTE FUNCTION sync_alert_route_windows();

-- Repair previously persisted search windows.
SET LOCAL row_security = off;
UPDATE routes r SET (depart_from, depart_to) = (
  SELECT min(a.depart_from), max(a.depart_to) FROM alert_rules a
  WHERE a.is_active AND a.origin_iatas @> ARRAY[r.origin_iata] AND a.destination_iatas @> ARRAY[r.destination_iata]
    AND r.cabin = ANY(a.cabins)
);
