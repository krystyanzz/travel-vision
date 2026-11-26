# TASKS.md — Plano Autônomo de 4 Fases (`travel-vision`)

Acompanhamento de execução ponta a ponta do MVP v2 (`travel-vision`: Monitor Dinheiro + Milhas + Bot Telegram + Explorar).

---

## FASE 1 — Auditoria, Skills Autorais e Contrato
- [x] Auditar estrutura atual do repositório `travel-vision` (stack, rotas, componentes, banco SQLite e dependências)
- [x] Carregar `supabase-postgres-best-practices` e aplicar nas especificações
- [x] Preencher `.agents/skills/flight-cpm-engine/SKILL.md` (fórmula CPM, benchmarks BR/internacionais, câmbio PTAX, Deal Score 0–100 e veredito `MILES`/`CASH`/`HOLD`)
- [x] Preencher `.agents/skills/flight-providers-compliance/SKILL.md` (Adapter Pattern, Cache-First, `NO_RESULTS` vs `PROVIDER_ERROR`, zero scraping autenticado, LGPD/ToS)
- [x] Atualizar `docs/ARCHITECTURE.md` (diagrama, schema PostgreSQL com índices compostos/parciais/covering + anti-lock, contratos REST `/api/explore`, `/api/deals`, `/api/alerts` e fluxo `services/telegram-bot/`)
- [x] Atualizar `AGENTS.md` (convenções, variáveis de ambiente, separação de branches e tabela de roteamento de skills)
- [x] Criar `docs/DECISIONS.md` e atualizar `.env.example` com `PROVIDER_MODE=mock` e chaves documentadas
- [x] Validação cruzada com Codex (4 apontamentos corrigidos: FKs compostas + índice completo CASCADE + roles/fencing token + `fare_snapshot_history` + precedência de veredito + alinhamento `/api/explore`, `/api/deals`, `/api/alerts`, `services/telegram-bot/` e `PROVIDER_MODE=mock`) + inicialização do Git local e commit `docs(arch): add architecture spec, custom skills and autonomous task plan`

---

## FASE 2 — Motor de Monitoramento, Cache SQL, Providers e CPM
- [x] Carregar skills obrigatórias (`flight-providers-compliance`, `flight-cpm-engine`, `supabase-postgres-best-practices`, `test-driven-development`, `systematic-debugging`, `requesting-code-review`, `verification-before-completion`)
- [x] Criar migration SQL PostgreSQL (`db/migrations/0001_initial_v2.sql`) com `routes`, `fare_snapshots`, `fare_snapshot_history`, `alert_rules`, `sent_notifications`, `telegram_links`, `fx_rates`, índices compostos/parciais/covering e RLS
- [x] Implementar `DealScoringEngine` via TDD (`src/core/cpm/`) com cobertura completa de moedas/PTAX, benchmarks, veredito `MILES`/`CASH`/`HOLD` e Deal Score 0–100
- [x] Implementar camada de providers plugáveis (`BaseAwardProvider`, `BaseCashProvider`, `SeatsAeroProvider`, `GoogleFlightsProvider`, `MockFlightProvider` com rotas realistas `VIX-GRU`, `GRU-LIS`, `GRU-MIA`, `GIG-LIS`, `GRU-MAD` em Smiles/LATAM/Azul/Aeroplan/Avios) e separação `OK` / `NO_RESULTS` / `PROVIDER_ERROR`
- [x] Implementar repositório dual (`postgresRepo` com `FOR UPDATE SKIP LOCKED` + `lock_token` + fallback local em `PROVIDER_MODE=mock`), worker agendado com TTL dinâmico e deduplicação atômica de alertas (`dedupe_key`)
- [x] Implementar endpoints REST em cache: `GET /api/explore`, `GET /api/deals`, `GET/POST/PATCH/DELETE /api/alerts`
- [x] Suíte de testes 100% verde (`npm run typecheck` + `npm test`, 105 passed + 3 PG integration) + revisão aprovada pelo Antigravity Neon sem bloqueios
- [x] Commit local: `feat(engine): add cache-first flight monitor, providers and CPM scoring`

---

## FASE 3 — Bot do Telegram em Linguagem Natural
- [x] Carregar skills obrigatórias (`telegram-bot-builder`, `tg-rich-messages`, `tg-markdown-to-rich`, `tg-rich-streaming`, `flight-cpm-engine`, `test-driven-development`, `requesting-code-review`, `verification-before-completion`)
- [x] Implementar serviço em `services/telegram-bot/` com suporte a **Webhook** (validando `X-Telegram-Bot-Api-Secret-Token`) e **Long Polling** configurável por variável de ambiente
- [x] Implementar tratamento resiliente de erros `429` (respeitando `retry_after`), `403` (usuário bloqueou o bot → marca link revogado/inativo) e `409` (conflito de webhook/polling)
- [x] Implementar vinculação `/start <token>` (consentimento LGPD + `/esquecer`) e endpoints `/api/telegram/link`, `/api/telegram/webhook`, `/api/telegram/unlink`
- [x] Implementar parser de alertas em linguagem natural via Structured Outputs (OpenAI/Gemini/Anthropic + fallback determinístico PT-BR) e resposta progressiva em streaming (`sendMessageDraft` → mensagem final)
- [x] Implementar notificações em tabela compacta (Rich Message Bot API 10.2/10.3 + fallback HTML) comparando **Milhas vs. Dinheiro** com botões estilizados (`success` / `danger`)
- [x] Implementar comandos `/alertas` e `/explorar <IATA>`
- [x] Testes de parser, formatação, streaming e rate-limit/erros `429`/`403`/`409` 100% verdes + revisão aprovada pelo Antigravity Neon
- [x] Commit local: `feat(bot): add telegram bot with rich alerts and natural language rules`

---

## FASE 4 — Frontend "Explorar", Simulador de CPM e QA Real
- [x] Carregar skills obrigatórias (`ui-ux-pro-max`, `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`, `flight-cpm-engine`, `agent-browser`, `verification-before-completion`)
- [x] Conectar `/explorar` (e cliente HTTP tipado `src/lib/exploreApi.ts`) a `/api/explore` com tabela densa responsiva
- [x] Implementar filtros multi-IATA (ex.: `VIX`, `GRU`, `GIG` + input livre), filtro de Deal Score mínimo `75` (toggle 1 clique + seletor), filtros de cabine/programa/veredito/diretos sincronizados na URL
- [x] Implementar coluna **"Milhas vs. Dinheiro"** com badge de veredito (`VALE MILHAS` / `VALE DINHEIRO` / `AGUARDAR`) e Deal Score visual (`0–100`)
- [x] Implementar drawer lateral (`ExploreDealDrawer.tsx`) com histórico de preço SVG, slider em tempo real de custo do milheiro (recalculando CPM, economia e veredito ao vivo) e botão **"Criar alerta no Telegram"** (integrado a `/api/alerts` + `/api/telegram/link`)
- [x] Implementar estados claros na UI para `PROVIDER_ERROR`, `NO_RESULTS`, dados sintéticos (`PROVIDER_MODE=mock`) e idade do cache (`cacheAgeSec`)
- [x] Subir o app localmente com `PROVIDER_MODE=mock` e validar filtros multi-IATA, filtro Deal Score ≥ 75, drawer, slider CPM (flip `VALE MILHAS` → `VALE DINHEIRO`), criação de alerta Telegram, estado `PROVIDER_ERROR` e console limpo (`0` erros) no navegador real
- [x] Rodar `npm run typecheck`, `npm test` (124 passed, 4 PG skipped) e `npm run build` 100% verdes
- [x] Commit local: `feat(ui): upgrade explore table, CPM simulator drawer and telegram link`
