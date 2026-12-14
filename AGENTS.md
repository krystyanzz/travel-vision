# AGENTS.md — Guia de Engenharia, Skills e Paralelização (`travel-vision`)

Este arquivo governa convenções de código, variáveis de ambiente, **roteamento obrigatório de skills** e divisão de diretórios por branch para operação paralela no **T3 Code (Antigravity Neon + Codex)** sem conflitos de merge.

Leia [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) antes de iniciar qualquer implementação v2.

---

## 1. Roteamento Obrigatório de Skills (`.agents/skills/`)

**REGRA:** Antes de escrever código ou propor mudanças em qualquer área abaixo, o agente **DEVE** carregar (ler o `SKILL.md`) todas as skills listadas para o contexto da sua tarefa.

| Contexto / Domínio | Branch Principal | Skills Obrigatórias (`.agents/skills/<nome>/SKILL.md`) | Skills Opcionais / Complementares |
|---|---|---|---|
| **Banco de Dados & Backend** *(PostgreSQL, migrations, pools, provider adapters, motor CPM, scheduler)* | `feat/monitoring-engine` | `supabase-postgres-best-practices`<br/>`flight-providers-compliance`<br/>`flight-cpm-engine`<br/>`test-driven-development` | `systematic-debugging` |
| **Bot Telegram & Alertas** *(grammY, webhook/polling, parser NL structured output, deduplicação, rich cards)* | `feat/telegram-bot` | `telegram-bot-builder`<br/>`tg-rich-messages`<br/>`tg-markdown-to-rich`<br/>`flight-cpm-engine`<br/>`test-driven-development` | `tg-rich-streaming` *(se streaming LLM)*<br/>`supabase-postgres-best-practices` *(se escrever queries SQL)* |
| **Frontend / UI & Explorar** *(Next.js App Router, React 19, busca multi-IATA, mapa/calendário, mobile/desktop)* | `main` / `feat/ui-explore-upgrade` | `impeccable`<br/>`web-design-guidelines`<br/>`vercel-react-best-practices`<br/>`vercel-composition-patterns`<br/>`ui-styling`<br/>`ui-ux-pro-max`<br/>`design-system` | `brand`, `design`, `banner-design`, `slides` *(apenas se gerar ativos visuais/marca)* |
| **QA, Debugging & Code Review** *(verificação final, testes E2E Playwright, investigação de bugs, PR review)* | Todas as branches | `verification-before-completion`<br/>`webapp-testing`<br/>`requesting-code-review`<br/>`systematic-debugging` | `agent-browser` *(para QA visual e testes interativos no navegador)* |

---

## 2. Regras Invioláveis de Conformidade (Zero Exceções)

1. **ZERO Scraping Autenticado:** Nunca automatize login em sites de companhias aéreas, programas de fidelidade (Smiles, LATAM Pass, Azul, Aeroplan, Avios, etc.) ou bancos. Nunca colete senhas, CPF, cookies de sessão ou credenciais de terceiros.
2. **ZERO Evasão de Proteções:** Nunca contorne CAPTCHA, WAF, anti-bot, rate limits ou ToS. Respeite `Retry-After` e limites diários configurados.
3. **Separação `NO_RESULTS` vs. `PROVIDER_ERROR`:** Resposta válida sem voos nunca incrementa falhas nem apaga dados sem coleta completa; erros de provedor aplicam backoff exponencial e preservam cache válido.
4. **LGPD por Padrão:** Para Telegram, armazene apenas `telegram_chat_id`, `telegram_username` (opcional), preferências de alerta e `consent_accepted_at`. Toda funcionalidade com dados do usuário suporta exclusão imediata em cascata (`/esquecer` / `DELETE /api/v2/telegram/unlink`) e isolamento por RLS.
5. **Transparência de Dados Sintéticos:** `MockFlightProvider` sempre retorna `availability: "mock"` e `isSynthetic: true`, sendo bloqueado automaticamente em `NODE_ENV === "production"` (salvo `ALLOW_MOCK_PROVIDERS=true` em staging isolado).
6. **Segredos Apenas no Servidor:** Nunca prefixe chaves com `NEXT_PUBLIC_`, nunca versione `.env.local` e nunca imprima tokens em logs ou respostas HTTP.

---

## 3. Stack e Comandos Essenciais

- **Runtime & Linguagem:** Node.js `>= 22`, TypeScript `5.8+` (`strict: true`, `allowJs: false`).
- **Web Framework:** Next.js `15.5+` (App Router), React `19`.
- **Banco de Dados (v2):** PostgreSQL `16+` (`pg` com pool separado API vs. Worker, SQL parametrizado `$1, $2, ...`, `FOR UPDATE SKIP LOCKED`, RLS).
- **Validação de Contratos:** `zod`.
- **Bot Telegram:** `grammy`.
- **Testes:** Vitest (`vitest run`).

```bash
npm install                   # instala dependências
npm run typecheck             # tsc --noEmit (obrigatório antes de PR)
npm test                      # vitest run (obrigatório antes de PR)
npm run build                 # valida build de produção Next.js (use NEXT_DIST_DIR=.cache/next-verify e limpe + restaure tsconfig.json para não sujar o repo)
npm run dev                   # servidor local em http://localhost:3000
npm run robots -- --status    # status dos robôs v1 (legado SQLite)
```

*(Scripts v2 já disponíveis em `main`: `db:migrate`, `worker:scheduler` e `bot:dev`.)*

---

## 4. Estrutura de Pastas (v1 + v2)

```text
travel-vision/
├── AGENTS.md                        # Este guia (governança e roteamento de skills)
├── .agents/skills/                  # Skills customizadas e de stack
│   ├── flight-cpm-engine/           # Fórmula CPM, benchmarks e Deal Score 0..100
│   ├── flight-providers-compliance/ # BaseAwardProvider, BaseCashProvider, Mock, LGPD/ToS
│   ├── impeccable/                  # Direção de design, polish, craft-floor e adaptação mobile/desktop
│   ├── webapp-testing/              # QA E2E visual e funcional com Playwright em Python
│   └── ...                          # supabase-postgres-best-practices, telegram-*, vercel-*, web-design-guidelines, etc.
├── docs/
│   ├── ARCHITECTURE.md              # Arquitetura v2, Schema SQL PG e Contratos API
│   ├── AUDITORIA-E-BENCHMARKING.md  # Auditoria técnica, plano de parcerias e status de providers
│   ├── fornecedores.md              # Matriz de provedores licenciados (cash e award)
│   ├── arquitetura.md               # Arquitetura histórica v1 (não apagar)
│   └── conformidade.md              # Checklist LGPD e licenças
├── db/
│   └── migrations/                  # [feat/monitoring-engine] Migrations SQL versionadas
├── services/
│   └── telegram-bot/                # [feat/telegram-bot] Bot Telegram (Webhook + Polling, Rich Messages, Streaming NL)
├── scripts/
│   ├── robots.ts                    # Runner v1 (legado)
│   ├── migrate.ts                   # [feat/monitoring-engine] Runner idempotente de migrations PG
│   └── worker.ts                    # [feat/monitoring-engine] Scheduler Cache-First (SKIP LOCKED)
└── src/
    ├── core/                        # DOMÍNIO PURO — PROIBIDO importar react ou next/*
    │   ├── contracts/               # ZONA CONGELADA (dono: feat/monitoring-engine)
    │   │   ├── fares.ts             # NormalizedCashFare, NormalizedAwardFare, Cabin
    │   │   ├── providers.ts         # ProviderFetchResult (OK | NO_RESULTS | PROVIDER_ERROR)
    │   │   ├── cpm.ts               # CpmResult, DealScoreResult, Verdict (MILES | CASH | HOLD)
    │   │   ├── alerts.ts            # AlertRuleDTO, ParsedAlertDraft, NotificationPayload
    │   │   └── api.ts               # Request/Response DTOs de /api/explore, /api/deals, /api/alerts
    │   ├── db/                      # [feat/monitoring-engine] Pools PG + fallback local mock, repos SQL
    │   ├── providers/               # [feat/monitoring-engine] BaseAwardProvider, BaseCashProvider, MockFlightProvider
    │   │   ├── base.ts
    │   │   ├── award/               # seatsAero.ts, economilha.ts, awardClaw.ts, composite.ts
    │   │   ├── cash/                # googleFlights.ts, travelpayouts.ts
    │   │   ├── mock/                # mockFlightProvider.ts
    │   │   └── fx/                  # bcbPtax.ts
    │   ├── cpm/                     # [feat/monitoring-engine] benchmarks.ts, engine.ts, score.ts
    │   ├── scheduler/               # [feat/monitoring-engine] TTL dinâmico, SKIP LOCKED, cota
    │   ├── alerts/                  # [feat/monitoring-engine / feat/telegram-bot] Deduplicação + Parser NL
    │   ├── assistant/               # Parser determinístico PT-BR (v1, reutilizado como fallback)
    │   ├── search/                  # Motor de busca v1 + bridge de awards (mergeAwards.ts, withMonitoringAwards.ts)
    │   ├── flex/                    # Férias flexíveis (v1)
    │   ├── miles/                   # Programas, simulador e carteira (v1)
    │   ├── partners/                # Parcerias de resgate com fonte
    │   ├── routes/                  # Malha AirLabs
    │   └── robots/                  # Motor legado SQLite v1 (congelado durante migração)
    ├── lib/                         # [feat/ui-explore-upgrade] Cliente HTTP tipado para /api/explore, /api/deals, /api/alerts
    ├── components/                  # [feat/ui-explore-upgrade] Componentes React e visualizações
    └── app/
        ├── api/
        │   ├── explore/             # [feat/monitoring-engine] GET /api/explore (Cache-First multi-IATA)
        │   ├── deals/               # [feat/monitoring-engine] GET /api/deals
        │   ├── alerts/              # [feat/monitoring-engine] CRUD /api/alerts + parse-nl
        │   ├── telegram/            # [feat/telegram-bot] /link, /webhook, /unlink
        │   └── ...                  # Rotas v1 legadas (não quebrar)
        └── ...                      # [feat/ui-explore-upgrade] Páginas Next.js App Router
```

---

## 5. Convenções de Código

- **Strict TypeScript:** Proibido `any` (use `unknown` + Zod/narrowing); proibido `@ts-ignore` / `@ts-expect-error` sem justificativa documentada.
- **Idioma:**
  - Código novo v2 (tipos, funções, colunas SQL, endpoints `/api/v2/*`, enums canônicos `MILES`/`CASH`/`HOLD` e `OK`/`NO_RESULTS`/`PROVIDER_ERROR`): **inglês**.
  - Textos voltados ao usuário final (UI, mensagens do Telegram, labels `VALE MILHAS` / `VALE DINHEIRO` / `AGUARDAR`, mensagens de erro HTTP): **português do Brasil (`pt-BR`)**.
- **Camadas finas:** `src/core/**` nunca importa `next/*`, `react` ou APIs de navegador. Route Handlers (`src/app/api/v2/**/route.ts`) apenas validam entrada com Zod, delegam para `src/core/` e serializam respostas/erros no envelope padrão (`docs/ARCHITECTURE.md` §8.1).
- **Dinheiro, câmbio e datas:** Valores monetários arredondados via `round2` apenas na saída/persistência (`numeric(12,2)`); nunca somar/subtrair moedas diferentes sem PTAX registrada; datas civis `YYYY-MM-DD`, timestamps UTC `ISO-8601` (`timestamptz`).
- **PostgreSQL (`supabase-postgres-best-practices`):**
  - Nunca executar chamadas HTTP dentro de transação SQL (use padrão Claim Tx 1 → HTTP → Batch Upsert ordenado Tx 2).
  - Queries sempre parametrizadas (`$1, $2, ...`), paginação keyset (`cursor`) em vez de `OFFSET`, RLS com `(SELECT current_setting(...))`, e blocos `DO $$ ... END $$;` para constraints idempotentes.
- **Testes (Vitest):** Testes colocalizados (`*.test.ts`), relógio injetável `now: () => Date`, zero rede real nos testes unitários. Testes de integração PG usam `DATABASE_URL_TEST` com `describe.skipIf(!process.env.DATABASE_URL_TEST)`.

### 5.1 Decisões Consolidadas de UI/UX e Produto (Não Regredir)

- **Tema padrão por dispositivo:** Sem escolha salva em `localStorage["tv-theme"]`, o site segue a preferência do sistema (`prefers-color-scheme: light` abre claro; caso contrário abre escuro). A escolha manual do usuário sempre prevalece.
- **Visual Precision Dark Search-First em PC e Mobile (`src/app/precision-dark.css`):** Sistema unificado de 3 superfícies (`--pd-bg`/`--pd-surface`/`--pd-elevated`), paridade Light/Dark WCAG AA, container único de `1280px` alinhado da navbar ao rodapé, `tabular-nums` em valores financeiros e escala estrita 4px/8px. Desktop (`>= 769px`) usa Hero search-first limpo e direto (sem `Border Beam`, sem pílula eyebrow, sem cards genéricos de benefícios e sem foto de avião) + retângulo de busca espaçoso (`padding: 28px 32px`), header compacto (`68px`) com pílula `Alertas` (FAB flutuante do Telegram oculto em `/`, `/explorar` e `/busca`, preservando acesso pelos alertas do header, atalho mobile e barra de abas), cartões Flighty Boarding Pass (`GRU ✈ LIS`) na Home e `/explorar`, faixa simétrica de 4 ferramentas e workbenches em 2 colunas no `/simulador` e `/carteira`. Mobile (`<= 768px`, `src/app/mobile-app.css`) mantém barra inferior nativa de 5 abas com `pb-safe`, Bottom Sheets com rolagem interna sem recorte e pílula de busca `"Para onde vamos?"`.
- **`/busca` limpa:** Não adicionar badges extras de veredito ou ponto de equilíbrio nos cards de voo da `/busca`. No mobile, manter o formulário recolhido em resumo compacto (`Origem → Destino · data · Editar`) quando aberto com parâmetros de busca e os filtros dentro de `<Sheet>` (voos primeiro).
- **Honestidade de milhas e taxas:** Sempre diferenciar junto ao número `"Faixa estimada · sem assento garantido"` (tabela/referência) de `"Resgate disponível"` (assento real de provider live). Nunca deduzir taxas de uma cabine diferente (ex.: Executiva) no ponto de equilíbrio de Econômica.
- **Navegação, Telegram e ergonomia 30+:** `Alertas` fica após `Carteira` no header; o pop-up de alertas mantém visual limpo com foco inequívoco no bot do Telegram; textos informativos respeitam piso `>= 13px`, inputs em `16px` (evitar zoom no iOS), áreas de toque `>= 44px` e zero rolagem lateral (`scrollWidth <= clientWidth`).
- **Delegação padrão para tarefas operacionais (`opencode/deepseek-v4.1-flash-free`):** Por preferência permanente do usuário, delegar por padrão via `delegate_task` ao provider `opencode` com modelo `opencode/deepseek-v4.1-flash-free` (DeepSeek V4.1 Flash Free) as tarefas operacionais e mecânicas — `git add`/`commit`/`push`, execução de `npm run typecheck`/`npm test`/`next build`, otimização de mídia (`ffmpeg`) e deploy quando a CLI/auto-deploy estiver autenticada — para economizar tokens do agente principal. Nunca passar tokens ou segredos em texto claro no prompt do agente delegado.

---

## 6. Variáveis de Ambiente

Todas as variáveis novas devem existir vazias em `.env.example` e preenchidas apenas em `.env.local` (ignorado pelo Git).

| Variável | Obrigatória | Branch / Escopo | Descrição |
|---|---|---|---|
| **Modo Global & Infraestrutura** | | | |
| `PROVIDER_MODE` | Não | Global (padrão `mock`) | `mock` \| `live`. Quando `mock`, tem **precedência** sobre `AWARD_PROVIDER` e `CASH_PROVIDER_DRIVER`, forçando `MockFlightProvider` e habilitando fallback de repositório local em memória se `DATABASE_URL` estiver vazia. |
| `ALLOW_MOCK_PROVIDERS` | Não | `feat/monitoring-engine` | Exceção estritamente para staging isolado (`"true"`). Em `NODE_ENV === "production"`, `MockFlightProvider` é bloqueado automaticamente salvo essa flag explícita. |
| `ALLOW_EPHEMERAL_MEMORY_REPO` | Não | `feat/monitoring-engine` | Permite repositório em memória em produção serverless sem PostgreSQL (apenas staging/preview sem alertas persistentes). |
| `DATABASE_URL` | Condicional | `feat/monitoring-engine`, `feat/telegram-bot` | Connection string PostgreSQL (preferencialmente via PgBouncer para API). Opcional apenas em `PROVIDER_MODE=mock` local (fallback em memória via `MonitoringRepository`). |
| `DATABASE_WORKER_URL` | Sim (Prod com PG) | `feat/monitoring-engine`, `feat/telegram-bot` | Conexão direta com papel separado que possui `BYPASSRLS`, usado pelo worker e pelo lookup do bot. |
| `DATABASE_DIRECT_URL` | Não | `feat/monitoring-engine` | Conexão direta PG para rodar `db:migrate` com um papel capaz de ler tabelas protegidas por `FORCE ROW LEVEL SECURITY`. |
| `DATABASE_URL_TEST` | Não | Testes | Banco isolado para testes de integração SQL. |
| `PG_API_POOL_MAX` | Não | `feat/monitoring-engine` | Máximo de conexões do pool da API (padrão `10`). |
| `PG_WORKER_POOL_MAX` | Não | `feat/monitoring-engine` | Máximo de conexões do pool do Worker (padrão `5`). |
| **Provider Adapters — Award (Milhas)** | | | |
| `AWARD_PROVIDER` | Não | `feat/monitoring-engine` | `seats_aero` \| `economilha` \| `awardclaw` \| `composite` \| `mock` \| `disabled`. |
| `SEATS_AERO_API_KEY` | Condicional | `feat/monitoring-engine` | Chave Seats.aero Partner API (`Partner-Authorization`). |
| `SEATS_AERO_PRODUCTION_APPROVED` | Condicional | `feat/monitoring-engine` | Defina `"true"` somente com aprovação escrita da Seats.aero para uso em produção. |
| `SEATS_AERO_DAILY_CALLS` | Não | `feat/monitoring-engine` | Teto diário de chamadas à Partner API (padrão `200`). |
| `ECONOMILHA_API_KEY` | Condicional | `feat/monitoring-engine` | Chave EconoMilha API (programas brasileiros: Smiles, LATAM Pass, Azul, TAP). |
| `ECONOMILHA_BASE_URL` | Não | `feat/monitoring-engine` | URL base da API EconoMilha (override opcional). |
| `ECONOMILHA_DAILY_CALLS` | Não | `feat/monitoring-engine` | Teto diário de chamadas EconoMilha (padrão `200`). |
| `AWARDCLAW_API_KEY` | Condicional | `feat/monitoring-engine` | Chave AwardClaw API (drops saver em Executiva/Primeira). |
| `AWARDCLAW_DAILY_CALLS` | Não | `feat/monitoring-engine` | Teto diário de chamadas AwardClaw (padrão `200`). |
| `AWARDCLAW_PRODUCTION_APPROVED` | Condicional | `feat/monitoring-engine` | Defina `"true"` somente após aprovação para uso em produção da AwardClaw. |
| **Provider Adapters — Cash (Dinheiro)** | | | |
| `CASH_PROVIDER_DRIVER` | Não | `feat/monitoring-engine` | `travelpayouts` \| `searchapi` \| `serpapi` \| `flightpowers` \| `mock`. |
| `TRAVELPAYOUTS_DAILY_CALLS` | Não | `feat/monitoring-engine` | Teto diário de chamadas Travelpayouts (padrão `1000`; o `ProviderBudget` reserva 10% para rotas `tier 0`/alertas). |
| `SEARCHAPI_API_KEY` | Condicional | `feat/monitoring-engine` | Chave SearchApi (Google Flights). |
| `SERPAPI_API_KEY` | Condicional | `feat/monitoring-engine` | Chave SerpApi (Google Flights — já usada na v1). |
| `SERPAPI_DAILY_CALLS` | Não | `feat/monitoring-engine` | Teto diário SerpApi (padrão `8`). |
| `FLIGHTPOWERS_BASE_URL` | Condicional | `feat/monitoring-engine` | Base URL do provedor FlightPowers. |
| `FLIGHTPOWERS_API_KEY` | Condicional | `feat/monitoring-engine` | Chave FlightPowers. |
| `TRAVELPAYOUTS_TOKEN` | Condicional | `feat/monitoring-engine` | Token Aviasales Data API para o calendário anual legado v1. |
| `TRAVELPAYOUTS_MARKER` | Não | `feat/monitoring-engine` | Marcador de afiliado nos links de saída. |
| `TRAVELPAYOUTS_SUB_ID` | Não | `feat/monitoring-engine` | SubID opcional anexado ao marker como `marker=ID.SubID` nos deep links Aviasales (sanitizado `[a-zA-Z0-9_-]{1,32}`; inválido é ignorado). |
| `TRAVELPAYOUTS_HUB_SWEEP_ENABLED` | Não | `feat/monitoring-engine` | Varredura dos 14 hubs brasileiros no worker (`src/core/scheduler/hubSweep.ts`). Padrão `true` quando o cash é `TravelpayoutsCashProvider` configurado; `false` desliga. |
| `TRAVELPAYOUTS_HUB_SWEEP_LIMIT` | Não | `feat/monitoring-engine` | Ofertas por hub no sweep (padrão `30`, teto `30`). |
| `TRAVELPAYOUTS_HUB_SWEEP_INTERVAL_SEC` | Não | `feat/monitoring-engine` | Intervalo mínimo entre varreduras do mesmo hub via lock persistente `shared_refresh_locks` (padrão `21600` = 6h, mínimo `900`). |
| `SKYSCANNER_AFFILIATE_BASE_URL` | Não | Servidor (`/api/voos/comprar`) | Link de tracking Skyscanner (Impact.com). Base sem placeholder recebe `?u=<destino>`; template com `{url}` na query recebe o destino codificado. Somente `https:` em host público; inválido ou vazio mantém o link original. Nunca usar `NEXT_PUBLIC_`. |
| `DECOLAR_AFFILIATE_BASE_URL` | Não | Servidor (`/api/voos/comprar`) | Mesmo padrão seguro do Skyscanner para links da Decolar. Links diretos de companhias aéreas nunca são embrulhados. |
| `AIRLABS_API_KEY` | Condicional | `feat/monitoring-engine` | Chave AirLabs (malha aérea em `/explorar`). |
| **Telegram Bot & Parser NL** | | | |
| `TELEGRAM_BOT_TOKEN` | Sim (Bot) | `feat/telegram-bot` | Token emitido pelo `@BotFather`. |
| `TELEGRAM_BOT_USERNAME` | Sim (Bot) | `feat/telegram-bot`, `feat/ui-explore-upgrade` (via API) | Username do bot sem `@` (para deep links `t.me/<bot>?start=...`). |
| `TELEGRAM_WEBHOOK_SECRET` | Sim (Prod) | `feat/telegram-bot` | Segredo verificado em `X-Telegram-Bot-Api-Secret-Token`. |
| `TELEGRAM_WEBHOOK_URL` | Condicional | `feat/telegram-bot` | URL pública do webhook do Telegram em produção. |
| `TELEGRAM_CALLBACK_SECRET` | Não | `feat/telegram-bot` | Chave dedicada à assinatura de callbacks. Quando omitida, a chave é derivada do token em contexto exclusivo. |
| `TELEGRAM_MODE` | Não | `feat/telegram-bot` | `polling` (dev local) \| `webhook` (produção). |
| `LLM_PROVIDER` | Não | `feat/telegram-bot` | `openai` \| `gemini` \| `anthropic` \| `disabled` (fallback determinístico). |
| `LLM_API_KEY` | Não | `feat/telegram-bot` | Chave da LLM para Structured Output de alertas NL. |
| `LLM_MODEL` | Não | `feat/telegram-bot` | Modelo rápido para JSON estruturado (ex.: `gpt-4o-mini`, `gemini-2.5-flash`). |
| **Segurança & App** | | | |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Sim (Prod) | `feat/monitoring-engine` | HTTP Basic Auth de `/admin/*` e `/api/v2/admin/*`. |
| `MONITORING_OWNER_HEADER_SECRET` | Condicional | `feat/monitoring-engine`, `feat/telegram-bot` | Chave dos cabeçalhos de identidade HMAC emitidos pelo autenticador. |
| `SESSION_SECRET` | Sim (sessão web) | `feat/monitoring-engine`, `feat/telegram-bot` | Chave HMAC exclusiva para emitir e validar o cookie `tv_owner_session`. |
| `APP_BASE_URL` | Sim (Prod) | `feat/telegram-bot`, `feat/monitoring-engine` | URL pública do site para deep links nas mensagens do Telegram. |

---

## 7. Separação de Diretórios por Branch (Paralelização Sem Conflito de Merge)

Para executar **Antigravity Neon + Codex** em worktrees/branches paralelas no T3 Code com **zero conflito de merge**, cada branch possui propriedade exclusiva (**Exclusive Ownership**) sobre seus caminhos:

### 7.1 Matriz de Propriedade Exclusiva por Branch

| Branch / Worktree | Pode criar e editar livremente | Proibido editar diretamente |
|---|---|---|
| **`feat/monitoring-engine`** *(Fase 2)* | `db/migrations/**`<br/>`scripts/migrate.ts`, `scripts/worker.ts`<br/>`src/core/contracts/**` *(dono oficial)*<br/>`src/core/db/**`<br/>`src/core/providers/**`<br/>`src/core/cpm/**`<br/>`src/core/scheduler/**`<br/>`src/core/alerts/dedupe*`<br/>`src/app/api/explore/**`<br/>`src/app/api/deals/**`<br/>`src/app/api/alerts/**` | `services/telegram-bot/**`<br/>`src/app/api/telegram/**`<br/>`src/lib/**`<br/>`src/components/**`<br/>`src/app/**/page.tsx`, `src/app/**/*Client.tsx`, `src/app/*.css` |
| **`feat/telegram-bot`** *(Fase 3)* | `services/telegram-bot/**`<br/>`src/app/api/telegram/**` | `db/migrations/**`<br/>`src/core/contracts/**`<br/>`src/core/db/**` *(usa interface injetada)*<br/>`src/core/providers/**`<br/>`src/core/cpm/**`<br/>`src/core/scheduler/**`<br/>`src/lib/**`, `src/components/**`, `src/app/**/page.tsx`, `src/app/*.css` |
| **`feat/ui-explore-upgrade`** *(Fase 4)* | `src/lib/**`<br/>`src/components/**`<br/>`src/app/**/page.tsx`<br/>`src/app/**/*Client.tsx`<br/>`src/app/globals.css`, `src/app/pages.css`, `src/app/layout.tsx` | `db/**`<br/>`scripts/**`<br/>`src/core/**` *(somente import/leitura de tipos)*<br/>`services/telegram-bot/**`<br/>`src/app/api/**` |

### 7.2 Protocolo para Pontos Compartilhados (Zero Merge Hell)

1. **`src/core/contracts/**` (Zona Congelada):**
   - `feat/monitoring-engine` é o único dono de `src/core/contracts/*`.
   - Enquanto `feat/monitoring-engine` não foi mergeada em `main`, `feat/telegram-bot` e `feat/ui-explore-upgrade` declaram tipos espelho estritamente dentro do seu escopo (`src/bot/contracts.local.ts` e `src/lib/api-v2-types.ts`) seguindo fielmente [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) §8, trocando para `@/core/contracts/*` após o rebase.
2. **`package.json` e `package-lock.json`:**
   - `feat/monitoring-engine`: adiciona `pg`, `@types/pg`, `zod`.
   - `feat/telegram-bot`: adiciona `grammy` (usar `fetch` nativo para chamadas LLM Structured Output).
   - `feat/ui-explore-upgrade`: preferencialmente **zero novas dependências** (usar CSS tokens existentes + React 19 + bibliotecas já instaladas).
   - No merge sequencial, a 2ª e 3ª branches executam `git rebase main && npm install` para regenerar o lockfile de forma limpa.
3. **`.env.example`:**
   - Cada branch adiciona suas variáveis apenas ao final do arquivo sob cabeçalho comentado próprio (`# --- [feat/monitoring-engine] ---`, `# --- [feat/telegram-bot] ---`), ou lista no PR para consolidação.
4. **Desacoplamento `scheduler` ↔ `alerts`:**
   - `feat/monitoring-engine` expõe um hook opcional `onSnapshotsUpserted?: (snapshots: FareSnapshotRecord[]) => Promise<void>` no worker (sem importar `src/core/alerts/`).
   - `feat/telegram-bot` expõe `evaluateAlertsForSnapshots(snapshots, repo, notifier)` via injeção de dependência, 100% testável sem importar `src/core/db/`.
   - O wiring final entra num commit mínimo pós-merge das duas branches.

### 7.3 Ordem Recomendada de Merge

```text
0. main (docs/ARCHITECTURE.md + AGENTS.md + skills customizadas)
   ├── [Paralelo] feat/monitoring-engine  ──► Merge #1 em main
   ├── [Paralelo] feat/telegram-bot       ──► Rebase em main → Wiring com src/core/db → Merge #2 em main
   └── [Paralelo] feat/ui-explore-upgrade ──► Rebase em main → Conecta /api/v2/* reais → Merge #3 em main
```

---

## 8. Definition of Done (DoD) por Branch

- [ ] **Skills carregadas:** Todas as skills obrigatórias da seção 1 para o domínio da branch foram aplicadas.
- [ ] **Conformidade:** Zero scraping autenticado, zero segredos no client, `NO_RESULTS` separado de `PROVIDER_ERROR`, mocks bloqueados em produção, LGPD respeitada.
- [ ] **Escopo limpo:** `git diff --name-only` toca exclusivamente arquivos permitidos na tabela §7.1.
- [ ] **Qualidade estática & testes:** `npm run typecheck`, `npm test` e `npm run build` passam com 0 erros (`verification-before-completion`).
- [ ] **Contratos sincronizados:** Qualquer alteração de schema SQL ou contrato JSON foi refletida em [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).
