-- Protocolo Comunitário Opt-In "Vi esse resgate" (Award API v2, nível de evidência `community_report`).
-- LGPD: schema fechado, ZERO PII. Nenhum texto livre, CPF, PNR, URL ou credencial é aceito.
-- O colaborador é representado apenas por `reporter_hash` (HMAC rotacionável, irreversível) e o
-- comprovante de exclusão apenas por `receipt_hash` (SHA-256 do token opaco entregue uma única vez).

CREATE TABLE IF NOT EXISTS community_award_reports (
  id                   uuid PRIMARY KEY,
  origin_iata          text NOT NULL CHECK (origin_iata ~ '^[A-Z]{3}$'),
  destination_iata     text NOT NULL CHECK (destination_iata ~ '^[A-Z]{3}$'),
  depart_date          date NOT NULL,
  cabin                text NOT NULL CHECK (cabin IN ('economy', 'premium_economy', 'business', 'first')),
  program              text NOT NULL CHECK (program ~ '^[a-z0-9_]{1,64}$'),
  miles                integer NOT NULL CHECK (miles BETWEEN 2000 AND 1500000),
  taxes_brl            numeric(12,2) CHECK (taxes_brl IS NULL OR (taxes_brl >= 0 AND taxes_brl <= 15000)),
  operating_carrier    text CHECK (operating_carrier IS NULL OR operating_carrier ~ '^[A-Z0-9]{2,3}$'),
  stops                smallint CHECK (stops IS NULL OR stops BETWEEN 0 AND 3),
  seats_observed       smallint CHECK (seats_observed IS NULL OR seats_observed BETWEEN 1 AND 9),
  qualifiers           text[] NOT NULL DEFAULT '{}'
                         CHECK (qualifiers <@ ARRAY['club_discount', 'promotion', 'points_plus_cash']::text[]),
  reliability          numeric(4,3) NOT NULL DEFAULT 1 CHECK (reliability > 0 AND reliability <= 1),
  reporter_hash        text NOT NULL CHECK (reporter_hash ~ '^[a-f0-9]{64}$'),
  receipt_hash         text NOT NULL CHECK (receipt_hash ~ '^[a-f0-9]{64}$'),
  idempotency_key_hash text CHECK (idempotency_key_hash IS NULL OR idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  reported_at          timestamptz NOT NULL,
  expires_at           timestamptz NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT community_award_reports_route_chk CHECK (origin_iata <> destination_iata),
  CONSTRAINT community_award_reports_ttl_chk CHECK (expires_at > reported_at)
);

-- Deduplicação por colaborador: um único relato vivo por (colaborador, rota, data, cabine, programa).
CREATE UNIQUE INDEX IF NOT EXISTS community_award_reports_reporter_slot_uidx
  ON community_award_reports (reporter_hash, origin_iata, destination_iata, depart_date, cabin, program);

-- Idempotency-Key escopada por colaborador.
CREATE UNIQUE INDEX IF NOT EXISTS community_award_reports_idempotency_uidx
  ON community_award_reports (reporter_hash, idempotency_key_hash)
  WHERE idempotency_key_hash IS NOT NULL;

-- Leitura de agregados ativos por rota (GET /api/v2/awards/reports e merge em /api/v2/awards/search).
CREATE INDEX IF NOT EXISTS community_award_reports_route_active_idx
  ON community_award_reports (origin_iata, destination_iata, cabin, depart_date, expires_at);

-- Expurgo periódico de relatos expirados.
CREATE INDEX IF NOT EXISTS community_award_reports_expires_idx
  ON community_award_reports (expires_at);

-- Tabela pública anônima (sem owner_id): RLS habilitado para negar acesso a qualquer papel sem política
-- explícita (ex.: papéis expostos via PostgREST). O dono da tabela (runner de migrations) não é afetado.
ALTER TABLE community_award_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE community_award_reports FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tv_api') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE community_award_reports TO tv_api;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'community_award_reports'
        AND policyname = 'community_award_reports_api_access'
    ) THEN
      CREATE POLICY community_award_reports_api_access ON community_award_reports
        FOR ALL TO tv_api USING (true) WITH CHECK (true);
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tv_worker') THEN
    GRANT SELECT, DELETE ON TABLE community_award_reports TO tv_worker;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = current_schema() AND tablename = 'community_award_reports'
        AND policyname = 'community_award_reports_worker_access'
    ) THEN
      CREATE POLICY community_award_reports_worker_access ON community_award_reports
        FOR ALL TO tv_worker USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;
