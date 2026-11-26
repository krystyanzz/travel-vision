# Registro de Decisões Arquiteturais — `travel-vision` (v2)

Este documento registra decisões técnicas tomadas autonomamente durante a evolução do `travel-vision` para o MVP v2 (Monitor de Passagens Dinheiro + Milhas + Bot Telegram).

*(O histórico de decisões da v1 continua preservado em [`docs/decisoes.md`](./decisoes.md).)*

---

## ADR-001 — Inicialização do Git e Histórico de Commits Locais
- **Data:** 2026-11-26
- **Decisão:** O diretório inicial não possuía `.git`. Inicializamos o repositório Git local na branch `main` com um commit inicial (`chore: baseline travel-vision v1 snapshot`) contendo o estado original da v1, seguido por exatamente 4 commits locais correspondentes às 4 fases:
  1. `docs(arch): add architecture spec, custom skills and autonomous task plan`
  2. `feat(engine): add cache-first flight monitor, providers and CPM scoring`
  3. `feat(bot): add telegram bot with rich alerts and natural language rules`
  4. `feat(ui): upgrade explore table, CPM simulator drawer and telegram link`
- **Justificativa:** Mantém diffs limpos e auditáveis por fase, sem misturar o código legado da v1 com os entregáveis da Fase 1 e sem executar nenhum `git push` automático.

---

## ADR-002 — Alinhamento de Endpoints REST e Estrutura do Bot
- **Data:** 2026-11-26
- **Decisão:**
  - Endpoints REST principais do motor v2 expostos em **`/api/explore`**, **`/api/deals`** e **`/api/alerts`** (além de `/api/telegram/link` e `/api/telegram/webhook`), preservando integralmente as rotas legadas v1 (`/api/voos`, `/api/ferias`, `/api/calendario`, `/api/assistente`, `/api/aeroportos`, `/api/parceiros`, `/api/rotas`).
  - Serviço do Bot Telegram estruturado em **`services/telegram-bot/`**, reutilizando tipos e motor puro de `src/core/` (sem duplicar lógica de CPM ou Deal Score).
- **Justificativa:** Atende diretamente o contrato solicitado para o MVP e evita quebrar qualquer tela existente da v1.

---

## ADR-003 — `PROVIDER_MODE=mock` Padrão e Persistência Dual (PostgreSQL + Fallback Local)
- **Data:** 2026-11-26
- **Decisão:**
  - `PROVIDER_MODE` assume **`mock`** por padrão quando não definido (ou quando chaves reais estiverem ausentes em desenvolvimento), garantindo execução local 100% funcional sem credenciais externas.
  - Em `NODE_ENV=production`, `MockFlightProvider` é bloqueado automaticamente salvo `ALLOW_MOCK_PROVIDERS=true` explícito.
  - O schema PostgreSQL completo com índices compostos, parciais, covering (`INCLUDE`), `FOR UPDATE SKIP LOCKED` e RLS vive em `db/migrations/0001_initial_v2.sql` com repositório PostgreSQL completo (`src/core/db/postgresRepo.ts`).
  - Quando `DATABASE_URL` não está configurada em modo `PROVIDER_MODE=mock`, o aplicativo utiliza automaticamente um repositório local compatível (`src/core/db/memoryRepo.ts`, pré-populado pelo `MockFlightProvider` + worker em processo) implementando exatamente a mesma interface `MonitoringRepository`.
- **Justificativa:** Permite rodar `npm test`, `npm run dev`, `/api/explore`, `/api/deals`, `/api/alerts`, `services/telegram-bot` e QA visual via `agent-browser` instantaneamente em qualquer máquina sem exigir um servidor PostgreSQL ligado, mantendo paridade completa com o backend PostgreSQL para produção.

---

## ADR-004 — Stack de Dependências Adicionadas na v2
- **Data:** 2026-11-26
- **Decisão:** Reutilizar integralmente Next.js 15 + React 19 + TypeScript 5.8 + Vitest 3.1 + CSS Design Tokens existentes (sem adicionar framework CSS paralelo). Adicionar apenas:
  - `zod` (validação de contratos API, providers e Structured Output do parser NL)
  - `pg` e `@types/pg` (driver PostgreSQL com pool configurável)
  - `grammy` (se necessário, ou cliente HTTP tipado nativo sobre `fetch` do Node 24 para Telegram Bot API 10.2 incluindo `sendRichMessage` / `sendMessageDraft` sem bloqueios de tipagem de métodos novos).
- **Justificativa:** Mínima superfície de dependências, build rápido e suporte completo a Bot API 10.2 (Rich Messages + Streaming Drafts).

---

## ADR-005 — Benchmarks Iniciais de Milheiro (CPM) e Deal Score
- **Data:** 2026-11-26
- **Decisão:** Adotar a tabela de benchmarks definida em [`.agents/skills/flight-cpm-engine/SKILL.md`](../.agents/skills/flight-cpm-engine/SKILL.md):
  - Smiles: `R$ 17,50`
  - Azul Fidelidade: `R$ 19,00`
  - LATAM Pass: `R$ 26,00`
  - Avios (Iberia/BA/Qatar/Aer Lingus): `R$ 55,00`
  - Aeroplan: `R$ 65,00`
  - Fallback genérico: `R$ 25,00`
- **Justificativa:** Valores representativos do mercado brasileiro atual, sempre sobrescrevíveis pelo usuário em tempo real via slider no drawer de `/explorar` ou parâmetro `userCpmCostBrl`.

---

## ADR-006 — Conformidade LGPD & ToS
- **Data:** 2026-11-26
- **Decisão:** Proibição absoluta de scraping autenticado e coleta de credenciais/PII. Todos os provedores estendem `BaseAwardProvider` / `BaseCashProvider` com `requiresUserCredentials: false` em nível de tipo e checagem de conformidade em runtime. Vínculos do Telegram armazenam apenas `telegram_chat_id`, `telegram_username` opcional e `consent_accepted_at`, com exclusão em cascata imediata (`/esquecer`).

---

## ADR-007 — Identidade, cota e histórico na Fase 2

- **Data** — 2026-11-26
- **Decisão** — Usar identidade assinada pelo servidor autenticador para o CRUD em PostgreSQL, com RLS em cada transação. O fallback de identidade local fica limitado ao mock em memória fora de produção.
- **Decisão** — Persistir a cota e o `Retry-After` por provedor no PostgreSQL para coordenar workers concorrentes. O cache e o histórico distinguem observações reais e sintéticas. O baseline usa o menor valor observado por dia, separado por programa nas tarifas em milhas.
- **Decisão** — Reservar notificações sob lock por vínculo, incluindo reservas em fila no limite diário. A chave inclui também uma faixa de score para representar melhorias que não alteram o preço. A Fase 3 pode ligar a entrega ao hook pós-ingestão da Fase 2.

## ADR-008 — Pareamento, confirmação e entrega via Telegram

- O mesmo handler atende webhook e long polling. O link expira em 15 minutos e o PostgreSQL guarda somente seu hash. O botão de aceite é autenticado e vinculado ao chat que solicitou o pareamento. Um chat tem um proprietário de cada vez, inclusive após revogação, até a exclusão do vínculo.
- Rascunhos persistentes contêm somente as preferências validadas. A migração `0002` aplica RLS e exclusão em cascata. O identificador do rascunho se torna o identificador público da regra para que confirmações concorrentes criem um único alerta.
- Os rascunhos do Telegram exibem o progresso da interpretação e o bot confirma com uma mensagem permanente. Em modo real, o parser pode enviar o pedido a um provedor de Structured Outputs. Em mock, ou na ausência de um resultado válido da IA, o parser usa as regras PT-BR.
- A entrega reutiliza a reserva de notificações da Fase 2. Uma resposta `403` revoga o vínculo. Uma resposta `429` adia novas tentativas e `409` encerra o polling. A tabela usa blocos da Bot API 10.2, com espaçamento compacto em 10.3 e HTML como fallback. [Changelog da Bot API](https://core.telegram.org/bots/api-changelog)

---

## ADR-009 — UI Explorar v2, Zero Dependências Extras e QA de Navegador na Fase 4
- **Data:** 2026-11-26
- **Decisão:**
  - Implementar o monitor de `/explorar` (`ExploreMonitorClient`, `ExploreDealDrawer`, `exploreHelpers`, `exploreApi`, `explore-monitor.css`) reutilizando 100% os design tokens CSS existentes (`src/app/globals.css`), `benchmarkForProgram`/`round2` de `src/core/cpm/` e SVG inline acessível para histórico de preço — **zero novas dependências de UI**.
  - Preservar o mapa de rotas (`RouteMapClient`) e o mapa de parceiros (`PartnerExplorer`) abaixo do monitor em `/explorar`, mantendo 100% de retrocompatibilidade com a v1.
  - Como o CLI global `agent-browser` não estava instalado na máquina, a validação real de navegador (DOM, cliques multi-IATA `VIX`/`GRU`/`GIG`, filtro `Deal Score ≥ 75`, abertura do drawer, gráfico SVG, movimento do slider de CPM de R$ 15 → R$ 95 invertendo o veredito de `VALE MILHAS` para `VALE DINHEIRO`, criação real de alerta em `POST /api/alerts`, simulação de `PROVIDER_ERROR` e console com 0 erros) foi executada diretamente no navegador integrado do T3 Code (`preview_*` sobre Chromium real).

## ADR-010 — Limites de coleta, sessão do proprietário e retentativas do Telegram

- A busca anônima registra demanda com limite por IP em rotas existentes. Alertas ativos definem a janela de varredura e a demanda mínima para a reserva de cota do tier 0. Pausar ou excluir uma regra recalcula a janela compartilhada. Cada regra pode cobrir até 20 pares e cada proprietário pode ter até 10 regras ativas.
- O BFF emite um cookie assinado de 30 dias antes de a tela disparar em paralelo a criação do alerta e o pareamento. A mesma identidade é usada nas transações isoladas por RLS. Integrações podem continuar usando a assinatura de cabeçalhos, com a opção de timestamp de cinco minutos.
- O worker e o lookup do bot usam uma conexão com `BYPASSRLS`. Em produção, `DATABASE_WORKER_URL` é obrigatória sempre que `DATABASE_URL` estiver configurada. A migração 0003 exige um papel de migração capaz de ler os alertas de todos os proprietários.
- O webhook compartilha o resultado de entregas concorrentes do mesmo update por processo. O polling avança o offset mesmo após erro isolado no handler. A fila de saída agenda retentativas de 429 e 5xx, respeita `Retry-After` e limita a entrega a quatro tentativas da fila. O worker processa a fila em ciclos independentes da chegada de novas tarifas. O parser admite até dez mensagens por minuto por chat em cada processo.
