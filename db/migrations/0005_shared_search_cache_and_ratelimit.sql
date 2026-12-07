-- Cache compartilhado de buscas (/busca, /ferias, /calendario), travas distribuídas anti-thundering-herd
-- e rate-limit persistente no PostgreSQL Neon (substituindo /tmp e Map efêmeros em serverless).

CREATE TABLE IF NOT EXISTS shared_search_cache (
  cache_key        text PRIMARY KEY,
  namespace        text NOT NULL CHECK (namespace IN ('voos', 'calendario', 'ferias', 'serpapi_explore')),
  origin_iata      text NOT NULL CHECK (origin_iata ~ '^[A-Z]{3}$'),
  destination_iata text CHECK (destination_iata IS NULL OR destination_iata ~ '^[A-Z]{3}$'),
  payload          jsonb NOT NULL,
  source_id        text NOT NULL,
  observed_at      timestamptz NOT NULL,
  expires_at       timestamptz NOT NULL,
  hit_count        integer NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shared_search_cache_ns_route_idx
  ON shared_search_cache (namespace, origin_iata, destination_iata);

CREATE INDEX IF NOT EXISTS shared_search_cache_expires_idx
  ON shared_search_cache (expires_at);

CREATE TABLE IF NOT EXISTS shared_refresh_locks (
  lock_key          text PRIMARY KEY,
  locked_until      timestamptz NOT NULL,
  last_refreshed_at timestamptz NOT NULL,
  last_status       text NOT NULL DEFAULT 'running' CHECK (last_status IN ('running', 'ok', 'error'))
);

CREATE INDEX IF NOT EXISTS shared_refresh_locks_until_idx
  ON shared_refresh_locks (locked_until);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key   text NOT NULL,
  window_start timestamptz NOT NULL,
  hits         integer NOT NULL DEFAULT 1 CHECK (hits >= 0),
  expires_at   timestamptz NOT NULL,
  PRIMARY KEY (bucket_key, window_start)
);

CREATE INDEX IF NOT EXISTS api_rate_limits_expires_idx
  ON api_rate_limits (expires_at);

-- Concede acesso mínimo necessário às roles dedicadas (tv_api e tv_worker) quando presentes no cluster.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tv_api') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE shared_search_cache, shared_refresh_locks, api_rate_limits TO tv_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tv_worker') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE shared_search_cache, shared_refresh_locks, api_rate_limits TO tv_worker;
  END IF;
END $$;
