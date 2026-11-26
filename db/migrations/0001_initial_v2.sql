-- gen_random_uuid() is built into PostgreSQL 16.

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. routes — Rotas monitoradas, TTL dinâmico e fila lock-free (SKIP LOCKED)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS routes (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  origin_iata            text NOT NULL CHECK (origin_iata ~ '^[A-Z]{3}$'),
  destination_iata       text NOT NULL CHECK (destination_iata ~ '^[A-Z]{3}$'),
  cabin                  text NOT NULL DEFAULT 'economy'
                           CHECK (cabin IN ('economy', 'premium_economy', 'business', 'first')),
  region_tag             text, -- 'domestic_br' | 'south_america' | 'north_america' | 'europe' | 'asia' | 'other'
  tier                   smallint NOT NULL DEFAULT 2 CHECK (tier BETWEEN 0 AND 3),
  priority_score         integer NOT NULL DEFAULT 350 CHECK (priority_score BETWEEN 0 AND 1000),
  ttl_cash_seconds       integer NOT NULL DEFAULT 21600 CHECK (ttl_cash_seconds >= 300),
  ttl_award_seconds      integer NOT NULL DEFAULT 10800 CHECK (ttl_award_seconds >= 300),
  active_alerts_count    integer NOT NULL DEFAULT 0 CHECK (active_alerts_count >= 0),
  search_hits_24h        integer NOT NULL DEFAULT 0 CHECK (search_hits_24h >= 0),
  is_active              boolean NOT NULL DEFAULT true,

  -- Estado da fila de worker (claim atômico com fencing token fora da chamada HTTP)
  refresh_status         text NOT NULL DEFAULT 'idle'
                           CHECK (refresh_status IN ('idle', 'processing')),
  locked_by              text,
  lock_token             uuid,
  locked_at              timestamptz,
  last_cash_status       text CHECK (last_cash_status IS NULL OR last_cash_status IN ('OK', 'NO_RESULTS', 'PROVIDER_ERROR')),
  last_award_status      text CHECK (last_award_status IS NULL OR last_award_status IN ('OK', 'NO_RESULTS', 'PROVIDER_ERROR')),
  last_cash_fetched_at   timestamptz,
  last_award_fetched_at  timestamptz,
  next_cash_refresh_at   timestamptz NOT NULL DEFAULT now(),
  next_award_refresh_at  timestamptz NOT NULL DEFAULT now(),
  consecutive_failures   smallint NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  last_error_code        text,
  last_error_message     text,
  depart_from            date,
  depart_to              date,
  next_cash_date         date,
  next_award_date        date,
  cash_provider_id       text,
  award_provider_id      text,
  cash_failures          smallint NOT NULL DEFAULT 0 CHECK (cash_failures >= 0),
  award_failures         smallint NOT NULL DEFAULT 0 CHECK (award_failures >= 0),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT routes_origin_dest_diff_chk CHECK (origin_iata <> destination_iata),
  CONSTRAINT routes_depart_range_chk CHECK (depart_from IS NULL OR depart_to IS NULL OR depart_from <= depart_to),
  CONSTRAINT routes_pair_cabin_uniq UNIQUE (origin_iata, destination_iata, cabin)
);

-- Índices parciais para claim rápido do worker (FOR UPDATE SKIP LOCKED)
CREATE INDEX IF NOT EXISTS routes_cash_queue_idx
  ON routes (priority_score DESC, next_cash_refresh_at ASC)
  WHERE is_active = true AND refresh_status = 'idle';

CREATE INDEX IF NOT EXISTS routes_award_queue_idx
  ON routes (priority_score DESC, next_award_refresh_at ASC)
  WHERE is_active = true AND refresh_status = 'idle';

-- Recuperação rápida de locks órfãos de workers que caíram
CREATE INDEX IF NOT EXISTS routes_stale_locks_idx
  ON routes (locked_at ASC)
  WHERE is_active = true AND refresh_status = 'processing';

CREATE INDEX IF NOT EXISTS routes_region_active_idx
  ON routes (region_tag, origin_iata, destination_iata)
  WHERE is_active = true;

CREATE TRIGGER routes_set_updated_at
  BEFORE UPDATE ON routes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. fare_snapshots — Cache-First de tarifas (cash + award) + CPM + Deal Score
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fare_snapshots (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  route_id               bigint NOT NULL REFERENCES routes (id) ON DELETE CASCADE,
  offer_fingerprint      text NOT NULL, -- SHA-256 curto canônico (chave do batch UPSERT ordenado)
  provider_id            text NOT NULL, -- 'seats_aero' | 'google_flights_searchapi' | 'travelpayouts' | 'mock_award' | 'mock_cash'
  kind                   text NOT NULL CHECK (kind IN ('cash', 'award')),
  origin_iata            text NOT NULL CHECK (origin_iata ~ '^[A-Z]{3}$'),
  destination_iata       text NOT NULL CHECK (destination_iata ~ '^[A-Z]{3}$'),
  depart_date            date NOT NULL,
  return_date            date,
  depart_at              timestamptz,
  arrive_at              timestamptz,
  cabin                  text NOT NULL CHECK (cabin IN ('economy', 'premium_economy', 'business', 'first')),
  program                text, -- 'smiles' | 'latam_pass' | 'azul_fidelidade' | 'aeroplan' | 'avios' | ...
  operating_carriers     text[] NOT NULL DEFAULT '{}',
  flight_numbers         text[] NOT NULL DEFAULT '{}',
  stops                  smallint CHECK (stops IS NULL OR stops >= 0),
  duration_min           integer CHECK (duration_min IS NULL OR duration_min > 0),

  -- Valores originais e normalizados em BRL (numeric exato)
  cash_amount            numeric(12,2) CHECK (cash_amount IS NULL OR cash_amount >= 0),
  cash_currency          text CHECK (cash_currency IS NULL OR cash_currency ~ '^[A-Z]{3}$'),
  cash_brl               numeric(12,2) CHECK (cash_brl IS NULL OR cash_brl >= 0),
  miles                  integer CHECK (miles IS NULL OR miles > 0),
  taxes_amount           numeric(12,2) CHECK (taxes_amount IS NULL OR taxes_amount >= 0),
  taxes_currency         text CHECK (taxes_currency IS NULL OR taxes_currency ~ '^[A-Z]{3}$'),
  taxes_brl              numeric(12,2) CHECK (taxes_brl IS NULL OR taxes_brl >= 0),
  fx_rate_used           numeric(10,4),
  fx_quoted_at           timestamptz,

  -- Métricas pré-computadas pelo flight-cpm-engine
  cash_reference_brl     numeric(12,2) CHECK (cash_reference_brl IS NULL OR cash_reference_brl > 0),
  cpm_achieved_brl       numeric(10,2),
  verdict                text CHECK (verdict IS NULL OR verdict IN ('MILES', 'CASH', 'HOLD')),
  deal_score             smallint CHECK (deal_score IS NULL OR deal_score BETWEEN 0 AND 100),
  score_breakdown        jsonb,

  -- Disponibilidade, transparência e TTL do cache
  seats_available        smallint CHECK (seats_available IS NULL OR seats_available >= 0),
  availability           text NOT NULL CHECK (availability IN ('confirmed', 'cached', 'unconfirmed', 'historical', 'mock')),
  is_synthetic           boolean NOT NULL DEFAULT false,
  seller                 text,
  deep_link              text,
  raw_meta               jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed_at            timestamptz NOT NULL,
  expires_at             timestamptz NOT NULL,
  is_active              boolean NOT NULL DEFAULT true,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT fare_snapshots_kind_payload_chk CHECK (
    (kind = 'cash'  AND cash_amount IS NOT NULL AND cash_currency IS NOT NULL AND miles IS NULL)
    OR
    (kind = 'award' AND miles IS NOT NULL AND program IS NOT NULL)
  ),
  CONSTRAINT fare_snapshots_fingerprint_uniq UNIQUE (offer_fingerprint)
);

-- Índice obrigatório de FK (JOINs rápidos e ON DELETE CASCADE sem table scan)
CREATE INDEX IF NOT EXISTS fare_snapshots_route_id_idx
  ON fare_snapshots (route_id);

-- Índice global score-first para paginação keyset multi-IATA (deal_score DESC, id ASC)
CREATE INDEX IF NOT EXISTS fare_snapshots_global_score_idx
  ON fare_snapshots (deal_score DESC, id ASC)
  INCLUDE (origin_iata, destination_iata, cabin, depart_date, kind, program, cash_brl, miles, taxes_brl, cpm_achieved_brl, verdict, seats_available, stops, availability, is_synthetic, observed_at)
  WHERE is_active = true;

-- Busca Multi-IATA + Cabine + Range de Datas + Ordenação por Deal Score (covering index)
CREATE INDEX IF NOT EXISTS fare_snapshots_multi_iata_score_idx
  ON fare_snapshots (origin_iata, destination_iata, cabin, depart_date, deal_score DESC, id ASC)
  INCLUDE (kind, program, cash_brl, miles, taxes_brl, cpm_achieved_brl, verdict, seats_available, stops, availability, is_synthetic, observed_at)
  WHERE is_active = true;

-- Filtro focado em Milhas (ex.: "até 90k milhas Smiles/Avios em executiva", estilo Seats.aero Explore)
CREATE INDEX IF NOT EXISTS fare_snapshots_award_miles_idx
  ON fare_snapshots (cabin, program, depart_date, miles ASC)
  INCLUDE (origin_iata, destination_iata, taxes_brl, cpm_achieved_brl, deal_score, verdict, seats_available, stops)
  WHERE is_active = true AND kind = 'award';

-- Ranking global de melhores achados por data e Deal Score (feed / radar / "para onde ir")
CREATE INDEX IF NOT EXISTS fare_snapshots_top_deals_idx
  ON fare_snapshots (origin_iata, depart_date, deal_score DESC, id ASC)
  INCLUDE (destination_iata, cabin, kind, program, cash_brl, miles, verdict)
  WHERE is_active = true AND deal_score >= 70;

-- Expiração / limpeza assíncrona de snapshots vencidos
CREATE INDEX IF NOT EXISTS fare_snapshots_expires_idx
  ON fare_snapshots (expires_at ASC)
  WHERE is_active = true;

CREATE TRIGGER fare_snapshots_set_updated_at
  BEFORE UPDATE ON fare_snapshots
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- 2b. fare_snapshot_history — Série histórica append-only (90 dias / p10, p50, p75)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fare_snapshot_history (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fare_snapshot_id       bigint REFERENCES fare_snapshots (id) ON DELETE SET NULL,
  route_id               bigint NOT NULL REFERENCES routes (id) ON DELETE CASCADE,
  cabin                  text NOT NULL CHECK (cabin IN ('economy', 'premium_economy', 'business', 'first')),
  kind                   text NOT NULL CHECK (kind IN ('cash', 'award')),
  program                text,
  depart_date            date NOT NULL,
  cash_brl               numeric(12,2) CHECK (cash_brl IS NULL OR cash_brl >= 0),
  miles                  integer CHECK (miles IS NULL OR miles > 0),
  taxes_brl              numeric(12,2) CHECK (taxes_brl IS NULL OR taxes_brl >= 0),
  cpm_achieved_brl       numeric(10,2),
  deal_score             smallint CHECK (deal_score IS NULL OR deal_score BETWEEN 0 AND 100),
  is_synthetic           boolean NOT NULL DEFAULT false,
  seats_available        smallint CHECK (seats_available IS NULL OR seats_available >= 0),
  observed_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS fare_snapshot_history_baseline_idx
  ON fare_snapshot_history (route_id, cabin, kind, observed_at DESC)
  INCLUDE (cash_brl, miles, cpm_achieved_brl, deal_score);

CREATE INDEX IF NOT EXISTS fare_snapshot_history_snapshot_id_idx
  ON fare_snapshot_history (fare_snapshot_id, observed_at DESC, id DESC)
  WHERE fare_snapshot_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. telegram_links — Vínculo pseudonimizado Telegram + Consentimento LGPD
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_links (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id              uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  owner_id               uuid NOT NULL DEFAULT gen_random_uuid(),
  telegram_chat_id       bigint,
  telegram_username      text,
  link_token_hash        text UNIQUE, -- SHA-256 do token de pareamento (uso único)
  link_token_expires_at  timestamptz,
  status                 text NOT NULL DEFAULT 'pending'
                           CHECK (status IN ('pending', 'linked', 'revoked')),
  consent_version        text NOT NULL DEFAULT 'lgpd-v1',
  consent_accepted_at    timestamptz,
  timezone               text NOT NULL DEFAULT 'America/Sao_Paulo',
  quiet_hours_start      smallint CHECK (quiet_hours_start IS NULL OR quiet_hours_start BETWEEN 0 AND 23),
  quiet_hours_end        smallint CHECK (quiet_hours_end IS NULL OR quiet_hours_end BETWEEN 0 AND 23),
  max_alerts_per_day     smallint NOT NULL DEFAULT 10 CHECK (max_alerts_per_day BETWEEN 1 AND 50),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT telegram_links_linked_consent_chk CHECK (
    status <> 'linked' OR (telegram_chat_id IS NOT NULL AND consent_accepted_at IS NOT NULL)
  ),
  CONSTRAINT telegram_links_id_owner_uniq UNIQUE (id, owner_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS telegram_links_active_chat_uidx
  ON telegram_links (telegram_chat_id)
  WHERE status = 'linked';

CREATE INDEX IF NOT EXISTS telegram_links_owner_id_idx
  ON telegram_links (owner_id);

CREATE TRIGGER telegram_links_set_updated_at
  BEFORE UPDATE ON telegram_links
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. alert_rules — Regras criadas via UI ou Linguagem Natural (Structured Output)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS alert_rules (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id              uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  telegram_link_id       bigint NOT NULL,
  owner_id               uuid NOT NULL,
  route_id               bigint REFERENCES routes (id) ON DELETE SET NULL,
  name                   text NOT NULL,
  raw_nl_query           text,
  origin_iatas           text[] NOT NULL CHECK (cardinality(origin_iatas) >= 1),
  destination_iatas      text[] NOT NULL CHECK (cardinality(destination_iatas) >= 1),
  depart_from            date NOT NULL,
  depart_to              date NOT NULL,
  cabins                 text[] NOT NULL DEFAULT ARRAY['economy']::text[],
  mode                   text NOT NULL DEFAULT 'both' CHECK (mode IN ('cash', 'award', 'both')),
  programs               text[] NOT NULL DEFAULT '{}', -- vazio = qualquer programa
  max_cash_brl           numeric(12,2) CHECK (max_cash_brl IS NULL OR max_cash_brl > 0),
  max_miles              integer CHECK (max_miles IS NULL OR max_miles > 0),
  min_cpm_brl            numeric(10,2) CHECK (min_cpm_brl IS NULL OR min_cpm_brl > 0),
  user_cpm_cost_brl      numeric(10,2) CHECK (user_cpm_cost_brl IS NULL OR user_cpm_cost_brl > 0),
  min_deal_score         smallint NOT NULL DEFAULT 70 CHECK (min_deal_score BETWEEN 0 AND 100),
  verdict_filter         text[] NOT NULL DEFAULT '{}', -- ex.: ARRAY['MILES']
  direct_only            boolean NOT NULL DEFAULT false,
  min_seats              smallint NOT NULL DEFAULT 1 CHECK (min_seats BETWEEN 1 AND 9),
  cooldown_seconds       integer NOT NULL DEFAULT 86400 CHECK (cooldown_seconds >= 900),
  is_active              boolean NOT NULL DEFAULT true,
  last_triggered_at      timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT alert_rules_date_range_chk CHECK (depart_to >= depart_from),
  CONSTRAINT alert_rules_id_owner_uniq UNIQUE (id, owner_id),
  CONSTRAINT alert_rules_telegram_owner_fkey
    FOREIGN KEY (telegram_link_id, owner_id)
    REFERENCES telegram_links (id, owner_id) ON DELETE CASCADE
);

-- Índices obrigatórios em FKs, RLS (owner_id) e matching multi-IATA pós-ingestão
CREATE INDEX IF NOT EXISTS alert_rules_telegram_link_id_idx
  ON alert_rules (telegram_link_id, owner_id);

CREATE INDEX IF NOT EXISTS alert_rules_route_id_idx
  ON alert_rules (route_id)
  WHERE route_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS alert_rules_owner_active_idx
  ON alert_rules (owner_id, is_active, id DESC);

CREATE INDEX IF NOT EXISTS alert_rules_origin_gin_idx
  ON alert_rules USING gin (origin_iatas)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS alert_rules_dest_gin_idx
  ON alert_rules USING gin (destination_iatas)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS alert_rules_active_dates_idx
  ON alert_rules (depart_from, depart_to)
  WHERE is_active = true;

CREATE TRIGGER alert_rules_set_updated_at
  BEFORE UPDATE ON alert_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. sent_notifications — Histórico e deduplicação atômica (anti-spam)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sent_notifications (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  alert_rule_id          bigint NOT NULL,
  telegram_link_id       bigint NOT NULL,
  fare_snapshot_id       bigint REFERENCES fare_snapshots (id) ON DELETE SET NULL,
  owner_id               uuid NOT NULL,
  dedupe_key             text NOT NULL,
  channel                text NOT NULL DEFAULT 'telegram' CHECK (channel IN ('telegram')),
  delivery_status        text NOT NULL DEFAULT 'queued'
                           CHECK (delivery_status IN ('queued', 'sent', 'failed', 'suppressed')),
  telegram_message_id    bigint,
  snapshot_cash_brl      numeric(12,2),
  snapshot_miles         integer,
  snapshot_cpm_brl       numeric(10,2),
  snapshot_deal_score    smallint CHECK (snapshot_deal_score IS NULL OR snapshot_deal_score BETWEEN 0 AND 100),
  snapshot_verdict       text CHECK (snapshot_verdict IS NULL OR snapshot_verdict IN ('MILES', 'CASH', 'HOLD')),
  payload_summary        jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message          text,
  sent_at                timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT sent_notifications_dedupe_uniq UNIQUE (alert_rule_id, dedupe_key),
  CONSTRAINT sent_notifications_alert_owner_fkey
    FOREIGN KEY (alert_rule_id, owner_id)
    REFERENCES alert_rules (id, owner_id) ON DELETE CASCADE,
  CONSTRAINT sent_notifications_telegram_owner_fkey
    FOREIGN KEY (telegram_link_id, owner_id)
    REFERENCES telegram_links (id, owner_id) ON DELETE CASCADE
);

-- Índices obrigatórios em TODAS as FKs (incluindo índice completo para ON DELETE CASCADE) + quota diária
CREATE INDEX IF NOT EXISTS sent_notifications_alert_rule_idx
  ON sent_notifications (alert_rule_id, owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS sent_notifications_telegram_link_all_idx
  ON sent_notifications (telegram_link_id, owner_id);

CREATE INDEX IF NOT EXISTS sent_notifications_telegram_daily_idx
  ON sent_notifications (telegram_link_id, created_at DESC)
  WHERE delivery_status IN ('queued', 'sent');

CREATE INDEX IF NOT EXISTS sent_notifications_fare_snapshot_idx
  ON sent_notifications (fare_snapshot_id)
  WHERE fare_snapshot_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS sent_notifications_owner_id_idx
  ON sent_notifications (owner_id);

-- ----------------------------------------------------------------------------
-- Tabela auxiliar: fx_rates (PTAX oficial do Banco Central do Brasil)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fx_rates (
  currency               text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  quoted_at              timestamptz NOT NULL,
  bulletin               text NOT NULL,
  buy                    numeric(10,4) NOT NULL CHECK (buy > 0),
  sell                   numeric(10,4) NOT NULL CHECK (sell > 0),
  source_id              text NOT NULL DEFAULT 'bcb-ptax',
  is_synthetic           boolean NOT NULL DEFAULT false,
  PRIMARY KEY (currency, quoted_at, bulletin, is_synthetic)
);

CREATE TABLE IF NOT EXISTS monitoring_provider_budget (
  provider_id text PRIMARY KEY,
  day date NOT NULL,
  calls integer NOT NULL DEFAULT 0 CHECK (calls >= 0),
  recent bigint[] NOT NULL DEFAULT '{}',
  blocked_until bigint NOT NULL DEFAULT 0
);

-- ----------------------------------------------------------------------------
-- Row-Level Security (RLS) otimizado com subselect em cache por query
-- ----------------------------------------------------------------------------
ALTER TABLE telegram_links     ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_rules        ENABLE ROW LEVEL SECURITY;
ALTER TABLE sent_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE telegram_links     FORCE ROW LEVEL SECURITY;
ALTER TABLE alert_rules        FORCE ROW LEVEL SECURITY;
ALTER TABLE sent_notifications FORCE ROW LEVEL SECURITY;

CREATE POLICY telegram_links_owner_isolation ON telegram_links
  FOR ALL
  USING (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid))
  WITH CHECK (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid));

CREATE POLICY alert_rules_owner_isolation ON alert_rules
  FOR ALL
  USING (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid))
  WITH CHECK (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid));

CREATE POLICY sent_notifications_owner_isolation ON sent_notifications
  FOR ALL
  USING (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid))
  WITH CHECK (owner_id = (SELECT NULLIF(current_setting('app.current_owner_id', true), '')::uuid));
