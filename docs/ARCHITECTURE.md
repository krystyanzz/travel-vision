# Travel Vision — Arquitetura Alvo (v2)

> **Status:** Especificação Arquitetural Oficial (v2)  
> **Documento histórico da v1 (protótipo SQLite):** [`docs/arquitetura.md`](./arquitetura.md)  
> **Guia operacional, branches e roteamento de skills:** [`AGENTS.md`](../AGENTS.md)  
> **Skills de domínio relacionadas:** [`flight-cpm-engine`](../.agents/skills/flight-cpm-engine/SKILL.md) · [`flight-providers-compliance`](../.agents/skills/flight-providers-compliance/SKILL.md) · [`supabase-postgres-best-practices`](../.agents/skills/supabase-postgres-best-practices/SKILL.md)

---

## 1. Resumo da Auditoria do Repositório Atual (v1)

Auditoria completa do estado atual do repositório `travel-vision` antes da migração v2:

| Dimensão | Estado Atual (v1) | Lacunas para v2 |
|---|---|---|
| **Stack & Dependências** | Next.js `15.5.28` (App Router), React `19.1.0`, TypeScript `5.8.3` (`strict: true`), Vitest `3.1.4`, `tsx`, `three`, `d3-geo`, `topojson-client`, `world-atlas`, `i18n-iso-countries`. | Sem driver PostgreSQL (`pg`), sem `zod` para contratos compartilhados, sem `grammy` para o Bot do Telegram. |
| **Rotas de Página (`src/app/`)** | `/`, `/busca`, `/ferias`, `/explorar`, `/carteira`, `/simulador`, `/radar`, `/privacidade`, `/admin`, `/admin/robos`. | Sem gestão de alertas (`/alertas`), sem pareamento Telegram, sem visualização unificada de Deal Score (0–100) + veredito `MILES`/`CASH`/`HOLD` e calendário de milhas. |
| **Rotas de API (`src/app/api/`)** | `/api/voos`, `/api/voos/atualizar`, `/api/calendario`, `/api/ferias`, `/api/ferias/atualizar`, `/api/assistente`, `/api/aeroportos`, `/api/parceiros`, `/api/rotas`. | Sem endpoints versionados `/api/v2/*`, sem paginação por cursor, sem CRUD de alertas, sem webhook do Telegram e sem contrato padronizado de erro/cota. |
| **Componentes (`src/components/`)** | 19 módulos: `Assistant`, `QuickSearch`, `AirportInput`, `DatePicker`, `PriceCalendar`, `FareBadges`, `PartnerExplorer`, `PartnerLink`, `RouteGlobe`, `HeroAircraft`, `ThemeToggle`, `useWallet`, `useHomeAirport`, etc. | Ainda acoplados às respostas v1 (`/api/voos`) e sem componentes de score/veredito v2. |
| **Núcleo de Domínio (`src/core/`)** | Puro (sem React/Next): `providers/` (interfaces iniciais + `SlidingWindowQuota`/`TtlCache`), `robots/` (motor, scheduler em `instrumentation.ts`, 5 robôs: Travelpayouts, SerpAPI Google, SerpAPI Explore, AirLabs, BCB PTAX), `search/`, `flex/`, `assistant/` (parser determinístico PT-BR com 160 frases), `partners/`, `routes/`, `miles/`, `pricing.ts`. | Nenhum adaptador de milhas implementado (10 programas em `src/core/robots/registry.ts` estão `sem_fonte`); `compare.ts` não produz Deal Score determinístico nem separa rigidamente `NO_RESULTS` de `PROVIDER_ERROR`. |
| **Persistência** | SQLite local (`node:sqlite` em `.data/travel-vision.db`) com tabelas `robot_state`, `robot_runs`, `source_errors`, `fares`, `fare_history`, `schedules`, `fx_rates`, `events`, `refresh_log` + cache em disco `.cache/airlabs` e `.cache/serpapi`. | SQLite não suporta concorrência multi-worker (`SKIP LOCKED`), RLS ou índices parciais/covering avançados para filtros multi-IATA + Deal Score em alto volume. |

---

## 2. Princípios Invioláveis de Conformidade (LGPD & ToS)

Detalhados na skill [`flight-providers-compliance`](../.agents/skills/flight-providers-compliance/SKILL.md):

1. **ZERO Scraping Autenticado e ZERO Credenciais de Terceiros:** Nunca automatizar login em programas de fidelidade, bancos ou companhias aéreas; nunca coletar senhas, CPF ou cookies de sessão.
2. **ZERO Evasão de Proteções:** Nunca contornar CAPTCHA, WAF, anti-bot ou rate limits. Respeitar `Retry-After` e limites diários.
3. **LGPD por Padrão:** Minimização de dados no Telegram (`telegram_chat_id`, `telegram_username` opcional, `consent_accepted_at`), isolamento por **Row-Level Security (RLS)** e exclusão em cascata imediata (`/esquecer` / `DELETE /api/v2/telegram/unlink`).
4. **Separação de Dados Sintéticos:** `MockFlightProvider` sempre emite `availability: "mock"` e `isSynthetic: true`, e é bloqueado automaticamente em `NODE_ENV === "production"`.
5. **Domínio Puro em `src/core/`:** Proibido importar `react` ou `next/*` em `src/core/`.

---

## 3. Diagrama de Componentes

```mermaid
flowchart TB
  subgraph Channels["Canais do Usuário"]
    WEB["Web App (Next.js 15 App Router)<br/>/busca · /ferias · /explorar · /alertas"]
    TG_USER["Usuário no Telegram"]
  end

  subgraph Edge["Camada de Borda"]
    API["API Cache-First (Next.js Route Handlers)<br/>/api/v2/* — Leituras em ms (Zero HTTP externo)"]
    TG_BOT["Bot Telegram (grammY)<br/>Webhook (Prod) / Long-Polling (Dev)"]
    NL_PARSER["NL Alert Parser<br/>LLM Structured Output (Zod)<br/>+ Fallback Determinístico (src/core/assistant)"]
  end

  subgraph Domain["Núcleo de Domínio (src/core — TypeScript Puro)"]
    SEARCH["Search & Calendar Service<br/>(Cache-First + Keyset Pagination)"]
    CPM["CPM & Deal Score Engine<br/>(R$/milheiro · MILES/CASH/HOLD · Score 0..100)"]
    ALERTS["Alert Evaluator & Deduplicator<br/>(dedupe_key + Cooldown + Price-Drop Override)"]
    WORKER["Scheduled Worker & Dynamic TTL Queue<br/>(Tx curta + FOR UPDATE SKIP LOCKED + Quota Guard)"]
  end

  subgraph Adapters["Provider Adapters (flight-providers-compliance)"]
    AWARD_BASE["BaseAwardProvider<br/>(OK | NO_RESULTS | PROVIDER_ERROR)"]
    CASH_BASE["BaseCashProvider<br/>(OK | NO_RESULTS | PROVIDER_ERROR)"]
    SEATS["SeatsAeroPartnerProvider<br/>(Seats.aero Partner API)"]
    GFLIGHTS["GoogleFlightsHostedProvider<br/>(SearchApi / SerpApi / FlightPowers)"]
    TRAVELPAY["TravelpayoutsCashProvider<br/>(Calendário Anual / Afiliado)"]
    MOCK["MockFlightProvider<br/>(Dev/CI — Bloqueado em Prod)"]
    PTAX["BcbPtaxFxAdapter<br/>(Câmbio Oficial BRL)"]
  end

  subgraph Storage["Persistência & Pooling"]
    POOL_API["Pool API (PgBouncer / Transaction Mode)<br/>statement_timeout=5s"]
    POOL_WRK["Pool Worker (Dedicated)<br/>statement_timeout=30s"]
    PG[("PostgreSQL 16+<br/>routes · fare_snapshots · alert_rules<br/>sent_notifications · telegram_links · fx_rates")]
  end

  WEB -->|"GET /api/v2/search · /calendar"| API
  API --> SEARCH
  SEARCH --> POOL_API --> PG
  SEARCH --> CPM
  SEARCH -.->|"Cache miss/stale → marca next_refresh_at=NOW()"| PG

  TG_USER <--> TG_BOT
  TG_BOT --> NL_PARSER --> POOL_API
  TG_BOT --> POOL_API

  WORKER --> POOL_WRK --> PG
  WORKER --> AWARD_BASE
  WORKER --> CASH_BASE
  WORKER --> PTAX

  AWARD_BASE --> SEATS
  AWARD_BASE --> MOCK
  CASH_BASE --> GFLIGHTS
  CASH_BASE --> TRAVELPAY
  CASH_BASE --> MOCK

  WORKER -->|"Batch UPSERT ordenado"| POOL_WRK
  WORKER -->|"Hook pós-ingestão"| ALERTS
  ALERTS --> CPM
  ALERTS -->|"ON CONFLICT DO NOTHING"| POOL_WRK
  ALERTS -->|"Push formatado (Rich/Markdown)"| TG_BOT
```

---

## 4. Provider Adapters, Cache-First e Concorrência Anti-Lock

### 4.1 Adapter Pattern & Estados de Resposta
Conforme [`flight-providers-compliance`](../.agents/skills/flight-providers-compliance/SKILL.md):
- **`BaseAwardProvider`**: `SeatsAeroPartnerProvider` + `MockFlightProvider.award`.
- **`BaseCashProvider`**: `GoogleFlightsHostedProvider` (drivers `searchapi`, `serpapi`, `flightpowers`), `TravelpayoutsCashProvider` + `MockFlightProvider.cash`.
- **Discriminação rígida de retorno:**
  - `OK`: dados válidos normalizados (validados via Zod).
  - `NO_RESULTS`: consulta válida sem oferta para a rota/data — **não** conta como erro, grava cache negativo para proteger cota.
  - `PROVIDER_ERROR`: erro de autenticação, rate limit (`429`), timeout, `5xx` ou `SCHEMA_MISMATCH` — incrementa `consecutive_failures`, aplica backoff exponencial até `8x` e **preserva snapshots válidos existentes**.

### 4.2 Estratégia Anti-Lock, Pooling e Concorrência (`supabase-postgres-best-practices`)

Para que o worker agendado atualize centenas de rotas sem bloquear leituras da UI nem causar deadlocks:

1. **Transações Curtas com Fencing Token — Zero Chamada HTTP Dentro de Transação (`lock-short-transactions`):**
   - **Tx 1 — Claim atômico com `lock_token` (`< 5 ms`):** Um único `UPDATE ... RETURNING` reivindica o lote de rotas vencidas usando `FOR UPDATE SKIP LOCKED` (`lock-skip-locked`) e gera um `lock_token = gen_random_uuid()` exclusivo para este claim:
     ```sql
     WITH claimed AS (
       SELECT id
       FROM routes
       WHERE is_active = true
         AND (
           refresh_status = 'idle'
           OR (refresh_status = 'processing' AND locked_at < now() - interval '10 minutes')
         )
         AND (next_cash_refresh_at <= now() OR next_award_refresh_at <= now())
       ORDER BY priority_score DESC, LEAST(next_cash_refresh_at, next_award_refresh_at) ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE routes r
     SET refresh_status = 'processing',
         locked_by = $2,
         lock_token = gen_random_uuid(),
         locked_at = now()
     FROM claimed c
     WHERE r.id = c.id
     RETURNING r.*;
     ```
   - **Fora de qualquer transação:** O worker chama `BaseAwardProvider` e `BaseCashProvider` via HTTP com `AbortSignal` e calcula CPM/Deal Score em memória.
   - **Tx 2 — Validação de `lock_token` + Batch UPSERT ordenado + Histórico (`< 15 ms`):**
     - Verifica primeiro `UPDATE routes SET refresh_status = 'idle', locked_by = NULL, lock_token = NULL, locked_at = NULL, ... WHERE id = $routeId AND lock_token = $claimToken RETURNING id`. Se `0` linhas forem atualizadas (porque outro worker reassumiu o lock órfão após timeout), aborta/faz `ROLLBACK` sem sobrescrever snapshots mais novos!
     - Ordena o lote de snapshots por `offer_fingerprint ASC` antes do `INSERT` (**ordem consistente de locks** — `lock-deadlock-prevention`).
     - Persiste em **um único comando multi-row `INSERT ... ON CONFLICT (offer_fingerprint) DO UPDATE`** em `fare_snapshots` e registra observações relevantes (novo ou variação `>= 3%` / mudança de assentos) em `fare_snapshot_history` (append-only) para preservar o baseline de 90 dias.
2. **Isolamento de Papéis, Pools e Timeouts (`conn-pooling` + `security-rls-basics`):**
   - **Papel `tv_api` (Pool API / PgBouncer Transaction Mode):** sujeito a RLS; cada transação autenticada executa `SELECT set_config('app.current_owner_id', $1, true)` (`is_local = true`, limitado à transação no PgBouncer), `max = 10`, `statement_timeout = '5s'`, `lock_timeout = '2s'`.
   - **Papel `tv_worker` (Pool Worker Dedicado):** role separada com `BYPASSRLS` (ou escopo restrito às tabelas de monitoramento/avaliação), `max = 5`, `statement_timeout = '30s'`, `lock_timeout = '3s'`, evitando que picos de ingestão esgotem conexões das buscas da UI.
3. **Leituras Lock-Free (MVCC) + Covering Indexes + Validação de Plano (`query-covering-indexes`):**
   - Como o PostgreSQL usa MVCC, leitores (`SELECT`) nunca bloqueiam escritores (`INSERT`/`UPDATE`).
   - Consultas multi-IATA (`origin_iata = ANY($1) AND destination_iata = ANY($2)`) ordenadas globalmente por `(deal_score DESC, id ASC)` contam com índice global score-first (`fare_snapshots_global_score_idx`) além de índices compostos por rota/cabine; planos reais devem ser verificados com `EXPLAIN (ANALYZE, BUFFERS)` na Fase 2.
4. **Paginação Keyset (`data-pagination`):**
   - Endpoints de listagem (`/api/explore`, `/api/deals`, `/api/alerts`) usam cursor keyset `(deal_score DESC, id ASC)` — complexidade `O(1)` em qualquer página, nunca `OFFSET`.

### 4.3 Política de TTL Dinâmico

| Tier / Condição | TTL Cash | TTL Award | Prioridade (`priority_score`) |
|---|---:|---:|---:|
| **Tier 0 (Hot):** embarque `<= 14 dias` OU `>= 3` alertas ativos | `15 min` (900 s) | `15 min` (900 s) | `900` |
| **Tier 1 (Alta):** embarque `15–60 dias` OU `1–2` alertas ativos | `60 min` (3.600 s) | `30 min` (1.800 s) | `650` |
| **Tier 2 (Padrão):** embarque `61–180 dias` | `6 h` (21.600 s) | `3 h` (10.800 s) | `350` |
| **Tier 3 (Longo Prazo):** embarque `> 180 dias`, sem alertas | `24 h` (86.400 s) | `12 h` (43.200 s) | `100` |
| **Backoff (`PROVIDER_ERROR`):** `consecutive_failures > 0` | `ttl * min(8, 2^f)` | `ttl * min(8, 2^f)` | `-50 * f` |

O worker percorre datas civis com um cursor separado para dinheiro e milhas. Cada resultado vazio completo invalida somente a data, o provedor e a modalidade consultados. Se a fonte falhar, o worker mantém o cache e retenta a mesma data após o backoff. O mínimo de cache negativo é de uma hora. A cota da v2 e as pausas de `Retry-After` são compartilhadas entre workers via PostgreSQL. A contagem da v1 continua no armazenamento legado.

Para executar o motor, aplique `npm run db:migrate` e inicie `npm run worker:scheduler`. Use `-- --once` para processar um lote. Em desenvolvimento, o modo `mock` sem `DATABASE_URL` mantém o cache e o worker no mesmo processo que atende as rotas. Em modo real, use `PROVIDER_MODE=live`, `AWARD_PROVIDER=seats_aero` e selecione `searchapi`, `serpapi` ou `flightpowers` em `CASH_PROVIDER_DRIVER`. O adaptador Travelpayouts continua disponível nas rotas v1.

Em produção, configure `DATABASE_URL` para um papel sem `BYPASSRLS` e `DATABASE_WORKER_URL` para um papel separado, com acesso à fila, snapshots, PTAX, reserva de notificações e leitura das regras de todos os proprietários. Se optar por `BYPASSRLS` para o worker, restrinja os privilégios de tabela às operações desse papel. Mantenha o modo de demonstração em um banco isolado. Configure `SEATS_AERO_PRODUCTION_APPROVED=true` após obter aprovação escrita do provedor. [Política de acesso da Seats.aero](https://docs.seats.aero/article/68-seatsaero-pro-api-access-limits-and-usage)

---

## 5. Motor de CPM e Deal Score (Resumo Operacional)

Especificação matemática completa em [`flight-cpm-engine`](../.agents/skills/flight-cpm-engine/SKILL.md):

- **Fórmula oficial:** `cpm_achieved_brl = (cash_price_brl - award_taxes_brl) / (miles / 1000)`.
- **Moedas:** Taxas em moeda estrangeira (USD/EUR/CAD/GBP) são convertidas exclusivamente via PTAX oficial (`fx_rates`); sem PTAX válida → `cpm_achieved_brl = null` e `verdict = "HOLD"`.
- **Benchmarks padrão (`R$/milheiro`):** `smiles` (`17.50`), `azul_fidelidade` (`19.00`), `latam_pass` (`26.00`), `avios` (`55.00`), `aeroplan` (`65.00`).
- **Vereditos canônicos:**
  - `MILES` (`VALE MILHAS`): `cpm >= reference * 1.08` e `tax_ratio < 0.55`.
  - `CASH` (`VALE DINHEIRO`): `cpm <= reference * 0.92` ou `tax_ratio >= 0.55`.
  - `HOLD` (`AGUARDAR`): zona `±8%`, falta de referência cash, falta de PTAX ou defasagem `> 48h`.
- **Deal Score (0–100):** `clamp(0, 100, round(S_cpm[0..45] + S_hist[0..25] + S_qual[0..20] + S_avail[0..10] - Penalties))` (para cash puro: `S_hist[0..70] + S_qual[0..20] + S_avail[0..10]`).

---

## 6. Bot do Telegram (Linguagem Natural + Deduplicação)

- **Transporte:** Cliente HTTP tipado com os contratos da grammY. `npm run bot:dev` inicia long polling em `TELEGRAM_MODE=polling` ou registra o webhook HTTPS em `TELEGRAM_MODE=webhook`. No modo webhook, o Next.js recebe as atualizações e valida `X-Telegram-Bot-Api-Secret-Token` com comparação timing-safe.
- **Vinculação LGPD (`telegram_links`):** Deep link `t.me/<bot>?start=<token>` (armazenado só como `SHA-256`, TTL 15 min) → tela inline de consentimento → `consent_accepted_at = now()`. Comando `/esquecer` exclui em cascata (`ON DELETE CASCADE`).
- **Parser em Linguagem Natural:**
  1. LLM Structured Output validado por Zod (`ParsedAlertDraftSchema`) com expansão de regiões (`Europa`, `EUA`, `Nordeste`, `SAO`, `RIO`).
  2. Fallback determinístico reaproveitando `src/core/assistant/parse.ts` (zero custo/offline).
  3. O bot apresenta o progresso com `sendMessageDraft` e envia o resumo final com botões inline. O rascunho contém as preferências estruturadas e expira em 15 minutos. A confirmação consome o rascunho e ativa a regra em uma única transação. O texto livre do pedido fica fora do banco.
- **Deduplicação atômica (`sent_notifications`):**
  - `dedupe_key = sha256(alert_rule_id|route_id|depart_date|kind|program|cabin|price_bucket_5pct|score_bucket_10pts|cooldown_window_id)`
  - `INSERT INTO sent_notifications (...) ON CONFLICT (alert_rule_id, dedupe_key) DO NOTHING RETURNING id`
  - **Price-Drop Override:** Queda `>= 10%` ou ganho `>= +10 pts` no `deal_score` permite nova reserva durante o cooldown. O limite diário, em UTC, contabiliza notificações em fila e enviadas.

Em PostgreSQL UTF-8, aplique `npm run db:migrate` e conceda ao papel da API acesso de leitura e escrita a `telegram_alert_drafts`, sujeito a RLS. O lookup de chats e hashes usa o papel restrito do worker com leitura de `telegram_links`. Nas conexões de escrita, o serviço define o proprietário na transação. O worker entrega as notificações após o commit da ingestão. Em mock sem banco, o cache, o vínculo e as regras ficam na memória do processo. Para compartilhar o pareamento do Next.js com um processo separado de polling, configure `DATABASE_URL` nos dois processos. Para produção via webhook, configure `TELEGRAM_WEBHOOK_URL` ou `APP_BASE_URL` com HTTPS.

---

## 7. Schema SQL Completo (PostgreSQL 16+)

Aplicando integralmente `supabase-postgres-best-practices`:
- Chaves primárias `bigint GENERATED ALWAYS AS IDENTITY` (`schema-primary-keys`) + `public_id uuid` para exposição segura.
- Tipos exatos: `numeric(12,2)`/`numeric(10,2)` para moeda e CPM, `timestamptz` para horários, `text` com `CHECK` (`schema-data-types`), identificadores em minúsculas (`schema-lowercase-identifiers`).
- Índices em **todas** as FKs (`schema-foreign-key-indexes`), índices compostos com colunas de igualdade antes de range (`query-composite-indexes`), índices parciais (`query-partial-indexes`) e covering indexes `INCLUDE` (`query-covering-indexes`) otimizados para filtros **multi-IATA**, datas, milhas e Deal Score.
- RLS otimizado com `(SELECT ...)` evitando avaliação por linha (`security-rls-basics` + `security-rls-performance`).

```sql
-- ============================================================================
-- Travel Vision v2 — PostgreSQL 16+ Schema (supabase-postgres-best-practices)
-- ============================================================================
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
```

> **Regra de Migration (`schema-constraints`):** Em migrations incrementais (`db/migrations/0002_*.sql`, ...), nunca use `ADD CONSTRAINT IF NOT EXISTS`; envolva em bloco `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '...') THEN ALTER TABLE ... ADD CONSTRAINT ...; END IF; END $$;`.

---

A migração `0003_audit_hardening.sql` adiciona `routes.search_hits_since` e os controles `sent_notifications.delivery_attempts` e `next_attempt_at`. O gatilho de alertas recalcula a janela das rotas inclusive em exclusões em cascata. Execute essa migração com `DATABASE_DIRECT_URL` usando um papel capaz de ler tabelas protegidas por `FORCE ROW LEVEL SECURITY`. Em execução com PostgreSQL, worker e lookup do bot conferem `BYPASSRLS` na inicialização.

## 8. Contratos JSON da API Interna (`/api/explore`, `/api/deals`, `/api/alerts` e `/api/v2/*`)

Os endpoints públicos do MVP v2 são servidos diretamente sob **`/api/explore`**, **`/api/deals`** e **`/api/alerts`** (além de **`/api/telegram/link`** e **`/api/telegram/webhook`**), mantendo compatibilidade com o namespace `/api/v2/*` e preservando integralmente as rotas legadas v1 (`/api/voos`, `/api/ferias`, `/api/calendario`, etc.). O serviço do Bot Telegram reside em **`services/telegram-bot/`** e reutiliza o domínio puro em `src/core/`.

- **`GET /api/explore`**: Busca multi-IATA Cache-First com filtros (`origins`, `destinations`, `cabin`, `mode`, `programs`, `maxMiles`, `minSeats`, `minDealScore`, `userCpmCostBrl`, `directOnly`, `cursor`, `limit`), retornando itens ranqueados por `dealScore`, `cpm` (`MILES`/`CASH`/`HOLD`), `cacheAgeSec`, `providerStatus` (`OK`/`NO_RESULTS`/`PROVIDER_ERROR`) e histórico resumido para o drawer.
- **`GET /api/deals`**: Feed ranqueado dos melhores achados (`dealScore >= 70` por padrão) com filtro por origem/região/programa/veredito e ordenação por Deal Score.
- **`GET/POST/PATCH/DELETE /api/alerts`**: CRUD de regras de alerta + `POST /api/alerts/parse-nl` (Structured Output + fallback PT-BR), integrado ao fluxo de criação a partir do drawer da UI e do bot em `services/telegram-bot/`.
- **`POST /api/telegram/link` & `POST /api/telegram/webhook`**: Geração de token de pareamento (`/start <token>`) e recebimento de updates validando `X-Telegram-Bot-Api-Secret-Token`.

### 8.1 Envelope de Erro Padrão

```json
{
  "error": {
    "code": "VALIDATION_ERROR | NOT_FOUND | UNAUTHORIZED | QUOTA_EXCEEDED | RATE_LIMITED | PROVIDER_ERROR | INTERNAL_ERROR",
    "message": "Mensagem segura em português do Brasil.",
    "retryAfterSec": 900,
    "details": {}
  }
}
```

### 8.2 Busca Multi-IATA Cache-First + CPM + Deal Score — `GET /api/explore`

**Query params:**
`origins=VIX,GRU,GIG&destinations=LIS,MAD,MIA&departFrom=2027-03-01&departTo=2027-03-31&cabin=business&mode=both&programs=smiles,avios&maxMiles=120000&minSeats=2&minDealScore=75&verdict=MILES&userCpmCostBrl=20.00&directOnly=false&limit=25&cursor=91:94821`

Os códigos de origem e destino precisam existir na base de aeroportos. As datas aceitam até o dia UTC de hoje mais 330 dias. Filtros inválidos retornam `400 VALIDATION_ERROR`. A busca registra demanda para até 20 rotas existentes, com até 10 registros de busca por minuto por IP em cada processo. O proxy deve fornecer um endereço confiável no último valor de `X-Forwarded-For`. As datas da busca são filtros de leitura. As janelas persistidas vêm do menor início e do maior fim dos alertas ativos da rota, com fallback para o horizonte rolante quando a janela está ausente ou passada.

`minSeats` (`1..9`) mantém apenas resgates com pelo menos esse número de assentos confirmados (assentos desconhecidos não passam); assim como `programs` e `maxMiles`, não remove as referências em dinheiro. No PostgreSQL o filtro é `(f.kind = 'cash' OR f.seats_available >= $n)`, sempre parametrizado.

**Busca ao vivo sob demanda (híbrida, Miles-First):** quando a consulta pede milhas, cabines premium ou programas e o cache ainda não tem resgates, o handler aciona `ensureLiveSearch(origins, destinations, { cabin, mode, departFrom, departTo })` (`src/core/db/liveSearch.ts`). Ele chama a Seats.aero (`fetchExploreAwards`, uma chamada cobre várias rotas/datas/cabines, cooldown de 15 min), o Google Flights hospedado (SerpApi/SearchApi) só para Executiva/Premium/Primeira com destino concreto (cache de 6 h, até 4 consultas) e o Travelpayouts para econômica (cooldown de 15 min). As rotas são travadas com `claimRoutes(ids)` (alvo exato, `FOR UPDATE SKIP LOCKED`), sem bloquear rotas não relacionadas. `NO_RESULTS` nunca incrementa falhas e `PROVIDER_ERROR` aplica backoff sem invalidar snapshots.

O custo pessoal recalcula o CPM, o veredito e o score em até três páginas de 100 candidatos por consulta. Passe os mesmos filtros ao avançar o cursor. O histórico no item contém até 30 observações diárias resumidas por rota, cabine, modalidade e, para milhas, programa. Em modo mock, `simulateError=1` sinaliza `PROVIDER_ERROR` mantendo as tarifas disponíveis em cache.

**Resposta `200 OK`:**
```json
{
  "query": {
    "origins": ["GRU", "GIG"],
    "destinations": ["LIS", "MAD", "CDG"],
    "departFrom": "2027-03-01",
    "departTo": "2027-03-31",
    "cabin": "business",
    "mode": "both",
    "programs": ["smiles", "avios"],
    "maxMiles": 120000,
    "minDealScore": 60,
    "userCpmCostBrl": 20.0
  },
  "cache": {
    "status": "fresh",
    "cacheAgeSec": 182,
    "updatedAt": "2026-11-25T18:12:00Z",
    "providerStatus": "OK",
    "isSynthetic": false,
    "cashUpdatedAt": "2026-11-25T18:10:00Z",
    "awardUpdatedAt": "2026-11-25T18:12:00Z",
    "nextRefreshAt": "2026-11-25T19:10:00Z",
    "refreshQueued": false,
    "providerStates": {
      "cash": { "providerId": "google_flights_searchapi", "lastStatus": "OK" },
      "award": { "providerId": "seats_aero", "lastStatus": "OK" }
    }
  },
  "fx": {
    "USD": { "sell": 5.4212, "quotedAt": "2026-11-24T13:05:00-03:00", "sourceId": "bcb-ptax" },
    "EUR": { "sell": 6.0522, "quotedAt": "2026-11-24T13:05:00-03:00", "sourceId": "bcb-ptax" }
  },
  "items": [
    {
      "id": 94821,
      "kind": "award",
      "providerId": "seats_aero",
      "isSynthetic": false,
      "availability": "confirmed",
      "origin": "GRU",
      "destination": "LIS",
      "departDate": "2027-03-10",
      "departAt": "2027-03-10T22:55:00-03:00",
      "arriveAt": "2027-03-11T11:30:00+00:00",
      "cabin": "business",
      "program": "smiles",
      "programName": "Smiles",
      "operatingCarriers": ["TP"],
      "flightNumbers": ["TP88"],
      "stops": 0,
      "durationMin": 575,
      "seatsAvailable": 2,
      "pricing": {
        "miles": 92000,
        "taxesBrl": 412.52,
        "taxesOriginal": { "amount": 68.16, "currency": "EUR" },
        "fxRateUsed": 6.0522,
        "fxQuotedAt": "2026-11-24T13:05:00-03:00",
        "cashReferenceBrl": 8950.0,
        "cashReferenceProviderId": "google_flights_searchapi"
      },
      "cpm": {
        "achievedBrl": 92.8,
        "referenceCostBrl": 20.0,
        "awardEffectiveCostBrl": 2252.52,
        "savingsBrl": 6697.48,
        "savingsPct": 74.83,
        "verdict": "MILES",
        "verdictLabelPtBr": "VALE MILHAS",
        "reason": "ABOVE_REFERENCE"
      },
      "dealScore": {
        "total": 99,
        "label": "Achado Raro",
        "breakdown": {
          "cpm": 45,
          "historical": 24,
          "quality": 20,
          "availability": 10,
          "penalties": 0
        }
      },
      "deepLink": "https://www.smiles.com.br/...",
      "observedAt": "2026-11-25T18:12:00Z",
      "warnings": [],
      "priceHistory": [
        { "observedAt": "2026-11-24T18:12:00Z", "cashBrl": null, "miles": 96300, "taxesBrl": 412.52, "dealScore": 95 }
      ]
    }
  ],
  "pagination": {
    "limit": 25,
    "nextCursor": "91:94821",
    "hasMore": true
  },
  "generatedAt": "2026-11-25T18:15:02Z",
  "capabilities": {
    "mode": "live",
    "awardLive": true,
    "premiumCashLive": true,
    "economyCashLive": true,
    "activeAwardProvider": "seats_aero",
    "activeCashProviders": ["travelpayouts", "google_flights_serpapi"]
  }
}
```

`capabilities` (sempre presente nas respostas da API; opcional no schema para retrocompatibilidade) descreve apenas quais fontes estão ativas — **nunca** chaves, URLs ou segredos. A UI usa esse campo para explicar resultados vazios (ex.: Executiva sem Seats.aero) e exibir as tabelas oficiais de referência (`src/core/miles/sweetSpots.ts`), que nunca são gravadas em `fare_snapshots`. Em `PROVIDER_MODE=mock` todos os campos `*Live` são `false`.

### 8.3 Feed de Melhores Achados — `GET /api/deals`

**Query params:** `origins=VIX,GRU,GIG&minDealScore=75&verdict=MILES&limit=20&cursor=<score:id>`

Retorna o mesmo formato de `items` + `pagination` + `cache` de `/api/explore`, pré-ordenado por `dealScore DESC, id ASC` e focado em oportunidades prontas para destaque na UI e no comando `/explorar <IATA>` do Telegram.

O campo opcional `minimumRelaxed: true` sinaliza que o corte padrão do feed foi flexibilizado. A paginação usa `hasMore` e o cursor da consulta efetivamente retornada. Um corte explícito não é flexibilizado.

#### Regras compartilhadas com a busca e as férias

- `/api/explore` aceita cidades como `BUE`, expande os aeroportos antes da consulta e elimina duplicatas. `departFrom` e `departTo` são datas civis inclusivas.
- A janela vai de hoje até 330 dias. Nas férias contam apenas as combinações em que a volta também cabe nesse prazo. Se o monitoramento falhar, `/api/voos` e `/api/ferias` podem retornar `coverageWarning` junto com os dados locais.
- Na apresentação, `checkout` tenta comprar uma tarifa específica, `search` abre uma pesquisa e `portal` abre o site institucional. Se o token de compra falhar, `/api/voos/comprar` retorna HTML com motivo, pesquisa alternativa e cabeçalho `X-TV-Booking`.
- O Assistente aceita texto e contexto opcional ou um pedido já interpretado para atualização. Corpos inválidos retornam HTTP 400.

### 8.4 Parser de Alerta em Linguagem Natural — `POST /api/alerts/parse-nl`

**Request:**
```json
{
  "text": "Me avisa executiva de GRU pra Europa em outubro até 90 mil milhas Smiles ou Avios, ou R$ 7500",
  "timezone": "America/Sao_Paulo"
}
```

**Resposta `200 OK`:**
```json
{
  "parserEngine": "llm_structured",
  "confidence": 0.94,
  "draft": {
    "name": "GRU → Europa (Executiva · Out/2027)",
    "originIatas": ["GRU"],
    "destinationIatas": ["LIS", "MAD", "CDG", "LHR", "FCO", "FRA", "AMS"],
    "departFrom": "2027-10-01",
    "departTo": "2027-10-31",
    "cabins": ["business"],
    "mode": "both",
    "programs": ["smiles", "avios"],
    "maxCashBrl": 7500.0,
    "maxMiles": 90000,
    "minCpmBrl": null,
    "minDealScore": 70,
    "verdictFilter": [],
    "directOnly": false,
    "minSeats": 1
  },
  "ambiguities": [],
  "assumed": ["Ano assumido: 2027", "Região 'Europa' expandida para 7 hubs principais"]
}
```

### 8.5 CRUD de Regras de Alerta — `/api/alerts`

Com `SESSION_SECRET`, o BFF emite um cookie `tv_owner_session` ao abrir `/explorar` ou em `POST /api/session` de mesma origem. `/api/alerts` e `POST /api/telegram/link` também podem iniciar a sessão. O cookie é `HttpOnly`, `SameSite=Lax` e `Secure` em produção. O payload `ownerId.exp.hmacSha256` expira em 30 dias. A sessão criada para o navegador identifica um proprietário anônimo. Mutações com o cookie exigem a origem do aplicativo.

O servidor autenticador pode enviar o UUID em `x-owner-id` e a assinatura HMAC-SHA-256 hexadecimal em `x-owner-signature`, usando `MONITORING_OWNER_HEADER_SECRET`. Com o cabeçalho opcional `x-owner-timestamp` (Unix em segundos), o autenticador assina `ownerId.timestamp` e a API aceita desvio de até 300 segundos. Sem timestamp, o payload legado é o UUID em minúsculas. O autenticador descarta cabeçalhos de identidade externos e gera os próprios após validar a sessão. Em mock local em memória sem `SESSION_SECRET`, a API também aceita a identidade local de desenvolvimento. O contexto de proprietário do PostgreSQL é definido em cada transação.

- **`GET /api/alerts?limit=20&cursor=<id>`**: Lista regras do `owner_id` (keyset pagination).
- **`POST /api/alerts`**: Valida `draft` com Zod, persiste `alert_rules` e promove/cria `routes` correspondentes para `tier <= 1`. Retorna `201 Created`. O máximo é de 20 pares origem × destino por regra e 10 alertas ativos por proprietário. Criação ou reativação acima do limite retorna `400 VALIDATION_ERROR`.
- **`PATCH /api/alerts/:publicId`**: Atualiza tetos, `minDealScore`, `verdictFilter`, `cooldownSeconds` ou `isActive`.
- **`DELETE /api/alerts/:publicId`**: Remove regra e notificações (`204 No Content`).

### 8.6 Vinculação e Webhook do Telegram — `/api/telegram/*`

A migração `0007_telegram_ephemeral.sql` cria `telegram_ephemeral` com RLS forçada. O papel de worker com `BYPASSRLS` precisa de SELECT, INSERT, UPDATE e DELETE. A tabela guarda chaves HMAC, contadores, identificadores de reserva e hashes dos desafios. O histórico textual permanece em memória por vínculo, com validade de 15 minutos. Web e worker usam o mesmo `TELEGRAM_CALLBACK_SECRET` ou derivam a chave do mesmo token do bot. As ações assinadas incluem chat, vínculo, operação e identificador, com validade até o fim do dia UTC seguinte.

A primeira reserva em `sent_notifications` vence após dois minutos. O worker também recupera reservas antigas sem agendamento, verifica novamente o vínculo, a regra e a validade da oferta, suprime envios obsoletos e percorre snapshots recentes por cursor de ID. A entrega é pelo menos uma vez em caso de interrupção entre a aceitação pelo Telegram e a gravação do resultado.

- **`POST /api/telegram/link`** → usa a identidade assinada da API de alertas e retorna `{ "deepLinkUrl": "https://t.me/<bot>?start=<token>", "expiresAt": "...", "botUsername": "...", "mode": "polling|webhook" }`. A resposta usa `Cache-Control: no-store`.
- **`POST /api/telegram/webhook`** valida o segredo em tempo constante antes de ler o corpo, limitado a 256 KiB. O PostgreSQL reserva o `update_id` por dois minutos e mantém atualizações concluídas por 24 horas. Erros transitórios liberam a reserva e retornam 503. O limite é de 60 atualizações por minuto e dez análises por minuto por chat, com cinco relatos a cada dez minutos.
- **`DELETE /api/telegram/unlink`** usa a identidade assinada do proprietário, apaga relatos antes de excluir vínculos, alertas, rascunhos e notificações, e expira o cookie do navegador. No Telegram, `/esquecer` restringe a exclusão ao proprietário, vínculo e chat de origem. Um vínculo revogado requer exclusão antes de mudar de chat. O aceite de pareamento ou de uso independente é único e expira em 15 minutos.

### 8.8 Observabilidade de Provedores & Saúde — `GET /api/v2/admin/providers` e `GET /api/v2/health`

```json
{
  "providers": [
    {
      "id": "seats_aero",
      "kind": "award",
      "complianceStatus": "personal_use_only",
      "configured": true,
      "lastStatus": "OK",
      "dailyCallsUsed": 42,
      "dailyLimit": 200,
      "lastSuccessAt": "2026-11-25T18:12:00Z",
      "consecutiveFailures": 0
    },
    {
      "id": "mock_flight",
      "kind": "both",
      "complianceStatus": "mock_only",
      "enabledInRuntime": false
    }
  ]
}
```
