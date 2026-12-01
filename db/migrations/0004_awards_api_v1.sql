-- API v1 de Milhas (Cache-First): clientes de API Key, cota diária e índices analíticos sub-50ms.

CREATE TABLE IF NOT EXISTS api_clients (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL,
  key_prefix      text NOT NULL,
  key_hash        text NOT NULL UNIQUE CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  plan            text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'partner')),
  rpm_limit       integer NOT NULL DEFAULT 60 CHECK (rpm_limit > 0),
  daily_limit     integer NOT NULL DEFAULT 1000 CHECK (daily_limit > 0),
  allow_synthetic boolean NOT NULL DEFAULT false,
  is_active       boolean NOT NULL DEFAULT true,
  last_used_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_client_usage (
  client_id      bigint NOT NULL REFERENCES api_clients (id) ON DELETE CASCADE,
  usage_date     date NOT NULL,
  requests_count integer NOT NULL DEFAULT 0 CHECK (requests_count >= 0),
  PRIMARY KEY (client_id, usage_date)
);

-- Índices parciais para leitura sub-50ms da API v1 (/api/v1/availability e /api/v1/calendar)
CREATE INDEX IF NOT EXISTS fare_snapshots_v1_award_availability_idx
  ON fare_snapshots (origin_iata, destination_iata, depart_date, cabin, miles)
  WHERE is_active = true AND kind = 'award';

CREATE INDEX IF NOT EXISTS fare_snapshots_v1_award_program_idx
  ON fare_snapshots (program, cabin, depart_date, deal_score DESC, id ASC)
  WHERE is_active = true AND kind = 'award';

CREATE INDEX IF NOT EXISTS fare_snapshots_v1_calendar_idx
  ON fare_snapshots (origin_iata, destination_iata, cabin, depart_date, kind)
  WHERE is_active = true;

-- Concede acesso mínimo necessário à role da API (tv_api) quando presente no cluster
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tv_api') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE api_clients, api_client_usage TO tv_api;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tv_api;
  END IF;
END $$;
