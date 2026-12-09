# Auditoria Externa, Benchmarking de Mercado e Roadmap de Evolução (`travel-vision`)

> **Data do registro:** 2026-11-30  
> **Branch de referência:** `feat/ux-quick-wins`  
> **Princípio norteador:** Evoluir o **Travel Vision** preservando sua identidade, arquitetura Cache-First, foco em transparência financeira (CPM real + PTAX oficial) e conformidade estrita (LGPD, zero scraping autenticado, zero valores simulados apresentados como assentos reais).

---

## 1. Avaliação Crítica da Auditoria Externa

A auditoria externa trouxe provocações úteis sobre lacunas reais de dados e maturidade estatística, mas **parte relevante do diagnóstico foi feita sobre o snapshot v1 (`main` / `e54db2d`)** e não refletia o que já foi entregue na arquitetura v2 da branch atual.

### 1.1 O que a auditoria apontou como ausente, mas já existe na v2
- **Motor determinístico Dinheiro vs. Milhas:** `DealScoringEngine` (`src/core/cpm/engine.ts`) já calcula CPM realizado, taxas convertidas pela PTAX oficial (`bcb-ptax`), ponto de equilíbrio (break-even), veredito (`MILES` / `CASH` / `HOLD`) e Deal Score determinístico (`0–100`).
- **Base de monitoramento e cache PostgreSQL:** Migrations SQL (`db/migrations/`), RLS, worker `FOR UPDATE SKIP LOCKED`, TTL dinâmico e dedupe de alertas já estão implementados.
- **Bot Telegram operacional:** `services/telegram-bot/` (grammY) com parser em linguagem natural, alertas deduplicados, deep links e exclusão imediata LGPD (`/esquecer`).
- **Exploração interativa e milheiro compartilhado:** `/explorar` já oferece split-view com mapa interativo, Deal Drawer, filtros multi-IATA e custo do milheiro sincronizado entre `/explorar`, `/simulador` e `/busca`, além do fluxo do Assistente para `"Vigiar esta rota no Telegram"`.

### 1.2 Onde concordamos e já agimos imediatamente
1. **Arquitetura multi-provedor para resgates com milhas:** Confiar apenas no `Seats.aero` deixava lacunas em programas brasileiros e dependência de único fornecedor. Implementamos camada híbrida composta (`EconoMilhaProvider` + `SeatsAeroProvider` + `AwardClawProvider` via `CompositeAwardProvider`) e ponte segura para o `/busca` (`/api/voos`).
2. **Sinalização de baixa amostra no calendário (`src/core/pricing.ts`):** Confirmamos que `priceLevel()` classificava dias como `"normal"` mesmo com menos de 4 amostras. Corrigimos para retornar `"insuficiente"` quando `n < 4`, refletido também na acessibilidade do calendário (`src/components/calendarLabels.ts`).

### 1.3 Onde concordamos parcialmente (roadmap planejado)
- **Curadoria de transferências (`src/core/miles/programs.ts`):** Confirmamos que todas as 9 rotas de transferência entre bancos e programas estão marcadas com `verified: false` e cobrem apenas 3 companhias brasileiras. A correção correta é verificar termos oficiais e adicionar fontes auditáveis (e programas internacionais como Iberia Plus, TAP, Aeroplan, Flying Blue, AAdvantage), **nunca** marcar `verified: true` sem URL oficial.
- **Histórico estatístico robusto:** Antes de qualquer ML, faz sentido evoluir o histórico com percentis sazonais (P25/P50/P75), janela mínima por rota/mês e transparência de cobertura (`amostras` e `última coleta`), seguindo a abordagem transparente de Google Flights e KAYAK.
- **Alertas contextuais avançados e carteira:** Alertas por CPM/desconto percentual e lembretes de expiração de milhas agregam alto valor mantendo privacidade (sem pedir senhas de bancos/programas).

### 1.4 O que descartamos ou postergamos conscientemente
- **Scraping autenticado ou automação de login em programas de fidelidade:** Incompatível com `AGENTS.md` §2, LGPD e ToS.
- **Exibir tabelas fixas ou estimativas como disponibilidade real de assentos:** Violaria a premissa central de transparência do Travel Vision.
- **Modelos de Machine Learning / previsão de preços agora:** Prematuro sem meses de série histórica densa por rota e cabine; estatística descritiva transparente é mais confiável e explicável.
- **Reescrever UI ou virar OTA/agência de venda:** Mantemos o posicionamento de radar/comparador independente com redirecionamento para emissão oficial.

---

## 2. Benchmarking de Mercado (Fatos Confirmados vs. Hipóteses)

| Plataforma | Origem | Fatos confirmados (documentação/site público) | Hipóteses / pontos não públicos | Aprendizado aplicável ao Travel Vision |
|---|---|---|---|---|
| **Trevis** (`trevis.app`) | BR | Compara passagens em dinheiro e milhas na mesma busca, destacando economia percentual e custo equivalente em reais. | Fontes exatas de coleta de milhas não são publicadas. | Reforçar na `/busca` a comparação direta dinheiro vs. milhas na mesma tela usando o milheiro real do usuário. |
| **HeyMiles** (`heymiles.com.br`) | BR | Busca flexível por múltiplos aeroportos, regiões, períodos amplos e alertas de emissão com milhas. | Mecanismo interno de inventário não documentado publicamente. | Manter e evoluir filtros multi-IATA/região no `/explorar` e alertas flexíveis por janela de datas no Telegram. |
| **EconoMilha** (`economilha.com`) | BR | Consulta de milhas (Smiles, LATAM Pass, Azul, TAP, AA, Delta, Turkish, Copa, Livelo, Esfera), inteligência de preços e página oficial de **Integração API** B2B sob consulta comercial. | Tabela de preços, limites e schema OpenAPI exigem contato comercial. | Principal candidato brasileiro licenciado para cobertura nacional; adaptador `EconoMilhaProvider` já estruturado. |
| **LalaFly** (`lalafly.com.br`) | BR | Calendário visual de resgates com milhas e alertas focados no público brasileiro. | Origem dos dados de inventário não divulgada. | Exibir calendário claro de resgates quando houver snapshots reais acumulados. |
| **TripMilhas** (`tripmilhas.com.br`) | BR | Visualização de disponibilidade em milhas por calendário e comparativo de datas. | Cobertura em tempo real vs. cache não detalhada publicamente. | Priorizar leitura rápida por mês/janela em vez de obrigar busca data-a-data. |
| **Seats.aero** (`seats.aero`) | Intl | Partner API documentada (`Partner-Authorization`), cobertura internacional (Aeroplan, Avios, TAP, Flying Blue, AA, United, LifeMiles); **não há suporte direto ao LATAM Pass** (voos LATAM apenas via parceiros), e cobertura comercial de Smiles/Azul exige confirmação por escrito. Plano Pro `US$ 9,99/mês` (1.000 req/dia, uso pessoal/dev); uso comercial requer aprovação escrita. | Disponibilidade exata de aprovação comercial e litígio em andamento com Air Canada podem afetar programas específicos. | Mantido com guarda explícita `SEATS_AERO_PRODUCTION_APPROVED=true` em produção. |
| **PointsYeah** (`pointsyeah.com`) | Intl | Exploração de destinos por pontos, filtro de bancos/programas transferíveis e alertas de resgate. | API para desenvolvedores restrita a parcerias comerciais (sem self-service público). | Inspiração para o filtro "com meus bancos/pontos" integrado à carteira sem exigir login bancário. |
| **Google Flights** (`google.com/travel/flights`) | Intl | Histórico de preços transparente ("baixo / típico / alto") com faixa típica em reais e explicação da janela de referência; feeds diretos de companhias/OTAs (apenas dinheiro). | Algoritmo interno exato de sazonalidade é proprietário. | Adotar transparência explícita de confiança estatística (`insuficiente` quando `n < 4`, evolução para faixas P25–P75). |
| **Skyscanner** (`skyscanner.com.br`) | Intl | Busca "Qualquer lugar" e "Mês mais barato" para descoberta flexível. | Parceria de API exige tráfego consolidado e proíbe cache livre. | Reforçar descoberta por orçamento/região no `/explorar` e no `/ferias`. |
| **KAYAK** (`kayak.com.br`) | Intl | Indicador de tendência "Comprar agora / Aguardar" acompanhado de nível de confiança e contexto histórico. | Modelo preditivo proprietário treinado em bilhões de buscas. | Já temos o veredito `MILES`/`CASH`/`HOLD`; evoluir exibindo a base amostral e data da última coleta. |
| **FlightConnections** (`flightconnections.com`) | Intl | Mapa de malha aérea direta e conexões por companhia/aliança. | Dados licenciados de schedules globais (OAG/Cirium). | Evoluir `/rotas` (AirLabs) conectando malha direta com rotas alternativas/posicionamento inteligente. |
| **AwardWallet** (`awardwallet.com`) | Intl | Oferece **Flight Award Search API** comercial (B2B) e gestão de saldos/expiração de programas. | Preço e cobertura BR completa sob contrato comercial. | Referência para lembretes de validade de pontos na carteira (com entrada manual do usuário, preservando LGPD). |
| **AwardTool** (`awardtool.com`) | Intl | Oferece **Enterprise API** licenciada por programa (~28 programas). | Custo enterprise sob proposta comercial; cobertura de programas BR a confirmar em contrato. | Candidato futuro de escala enterprise caso o projeto valide tração comercial. |
| **point.me** (`point.me`) | Intl | Guia passo a passo de emissão e transferências de pontos com foco em usabilidade para iniciantes. | Sem API pública aberta para terceiros. | Melhorar o passo a passo de emissão no Deal Drawer (transferência + link oficial do programa). |
| **Fly.deals** (`fly.deals`) | Intl | Curadoria enxuta de tarifas-oportunidade com foco em desconto real sobre média histórica. | Curadoria híbrida editorial + monitor próprio. | Alinhado ao nosso ranking por `Deal Score` e página `/explorar`. |

---

## 3. Consulta Real de Passagens com Milhas — Investigação, PoCs e Implementação

### 3.1 Realidade empírica do mercado e PoCs isoladas executadas

Realizamos testes HTTP reais isolados (sem comprar assinaturas, sem contornar autenticação/WAF e sem gravar dados simulados como reais):

| Fonte investigada | Endpoint / Evidência testada | Resultado da PoC ao vivo | Cobertura relevante | Decisão técnica |
|---|---|---|---|---|
| **Seats.aero Partner API** | `GET https://seats.aero/partnerapi/search` | HTTP `401` (`missing_partner_key`) — confirma contrato e cabeçalho `Partner-Authorization`. | Aeroplan, Avios, TAP, Flying Blue, AA, United, LifeMiles (**sem suporte direto ao LATAM Pass**; Smiles/Azul a confirmar por escrito). | **Mantido e integrado** (`src/core/providers/award/seatsAero.ts`), bloqueado em produção sem `SEATS_AERO_PRODUCTION_APPROVED=true`. |
| **AwardClaw API** | `GET https://www.awardclaw.com/api/v1/openapi.json` e `/api/v1/drops` | HTTP `200` no **OpenAPI 3.1.0 oficial** (schemas `Drop` e `DropDate` validados); HTTP `401` em `/drops` sem `Bearer ac_live_*`. | Drops Business/First saver (Aeroplan, AA, Flying Blue, United, Virgin Atlantic, Alaska, Turkish, KrisFlyer; Pro+ `US$ 15/mês`, 1.000 req/dia). | **Implementado** (`src/core/providers/award/awardClaw.ts`) com guarda `AWARDCLAW_PRODUCTION_APPROVED=true` em produção. |
| **EconoMilha API** | `GET https://www.economilha.com/integracao-api` | HTTP `200` na página comercial oficial; sem OpenAPI público (acesso B2B sob contrato). | Smiles, LATAM Pass, Azul, TAP, AA, Delta, Turkish, Copa, Livelo, Esfera + histórico. | **Implementado** (`src/core/providers/award/economilha.ts`) via `ECONOMILHA_BASE_URL` (HTTPS obrigatório) + `ECONOMILHA_API_KEY` + validação Zod estrita. |
| **Award Travel Finder MCP/API** | `POST https://mcp.awardtravelfinder.com/mcp` | HTTP `401` exigindo OAuth 2.1 Bearer (`mcp:read`); Builder API `US$ 49/mês` (150k req/mês). | 27+ companhias (inclui Smiles, TAP, Iberia, Aeroplan, BA, Qatar, AA, United; não cobre LATAM/Azul). | **Mapeado como candidato comercial futuro** (exige OAuth interativo ou plano Builder). |
| **AwardSecrets MCP** | `POST https://awardsecrets.com/mcp` (`initialize`, `tools/list`, `tools/call` `GRU→LIS`) | HTTP `200` sem chave (20/h, 60/dia), porém o próprio payload retorna `"availability_checked": false`. | Apenas estimativas de tabela/transferência, **sem assentos reais**. | **Descartado como fonte de disponibilidade** — exibir tabela fixa como assento violaria nossas regras de transparência. |
| **Portais oficiais (LATAM Pass, Azul, TAP, Smiles)** | Documentação de desenvolvedores oficial | LATAM Pass PNA é para parceiros de acúmulo; Azul APIM é B2B fechado; TAP NDC foca tarifas em dinheiro; Smiles não possui API pública de resgates. | Programas brasileiros. | **Caminho comercial/parceria** no médio/longo prazo; manter links diretos oficiais de emissão. |
| **Scrapers OSS (`AwardWiz`, `Flightplan`, `avios-cli`, Apify)** | Análise de repositórios e arquitetura | Dependem de scraping em browser headless, cookies autenticados ou contorno anti-bot. | Variável. | **Descartados definitivamente** (`AGENTS.md` §2 e `flight-providers-compliance`). |
| **AwardTool Enterprise / AwardWallet API / PointsYeah** | Páginas comerciais B2B | Exigem contrato empresarial e negociação direta. | Variável (28+ programas no AwardTool). | **Postergados** para fase de escala comercial. |

### 3.2 Arquitetura híbrida implementada

Reaproveitando integralmente os contratos (`BaseAwardProvider`, `AwardExplorer`, `ProviderFetchResult`), cache, deduplicação, cotas diárias e `DealScoringEngine`:

1. **`AwardClawProvider`** (`src/core/providers/award/awardClaw.ts`): consome `/api/v1/drops` conforme OpenAPI 3.1.0 verificado, converte cada `DropDate` em `NormalizedAwardFare` (com `availability: "cached"`, taxas em `USD`, `isSynthetic: false`) e separa rigorosamente `NO_RESULTS` de `PROVIDER_ERROR` (`401`, `429` com `Retry-After`, `SCHEMA_MISMATCH`, `POLICY_BLOCKED`).
2. **`EconoMilhaProvider`** (`src/core/providers/award/economilha.ts`): consome endpoint B2B configurado em `ECONOMILHA_BASE_URL` + `ECONOMILHA_API_KEY`, normaliza programas brasileiros e internacionais (`smiles`, `latam_pass`, `azul_fidelidade`, `tap`, `aadvantage`, `aeroplan`, `avios`, `flying_blue`, etc.) com validação Zod defensiva.
3. **`CompositeAwardProvider`** (`src/core/providers/award/composite.ts`): executa múltiplos provedores configurados em paralelo, suporta degradação parcial (se 1 falhar e outro retornar `OK`, entrega resultados válidos sem derrubar a coleta), preserva o cache (se todos falharem ou 1 falhar e outro der `NO_RESULTS`, propaga `PROVIDER_ERROR` para não sobrescrever cache bom) e deduplica mantendo o registro mais rico (`confirmed > cached > historical > unconfirmed > mock`, assentos, taxas, voos, duração).
4. **Orquestração automática (`registry.ts` e `db/runtime.ts`):** Quando `PROVIDER_MODE=live`, o registry ativa automaticamente todos os provedores configurados e os combina via `CompositeAwardProvider` quando há 2 ou mais ativos; o `liveCoordinator()` agora aceita qualquer `AwardExplorer` utilizável (`EconoMilha`, `SeatsAero`, `AwardClaw` ou `CompositeAwardProvider`).
5. **Ponte real para `/busca` (`src/core/search/mergeAwards.ts` e `src/app/api/voos/route.ts`):** Quando `capabilities.awardLive === true`, `/api/voos` consulta os snapshots reais não sintéticos do `monitoringRuntime`, converte taxas pela PTAX oficial (`convertToBrl` com guarda de frescor de 7 dias), calcula `valuePerThousand` contra a menor tarifa em dinheiro do dia, adiciona viagens/resultados de milhas e atualiza o status das modalidades (`com_resultados`), **nunca** vazando mocks nem inventando câmbio.

### 3.3 Classificação honesta de status e credenciais necessárias

> **Status oficial da consulta real de milhas:** **`Implementada, mas dependente de credenciais`**

- **O que foi validado:** Testes unitários completos com fixtures realistas, validação de contratos/Zod, composição multi-provedor, ponte `/api/voos`, checagem de conformidade (bloqueio em produção sem aprovação explícita) e PoCs HTTP ao vivo confirmando endpoints, headers de autenticação e especificação OpenAPI 3.1.0.
- **O que falta para operar com inventário real em produção:** Configurar pelo menos um conjunto de credenciais válidas e autorizadas no ambiente de produção:
  - **Cobertura Brasil prioritária (EconoMilha B2B):** `PROVIDER_MODE=live`, `ECONOMILHA_API_KEY`, `ECONOMILHA_BASE_URL` (após contrato comercial).
  - **Cobertura global + Smiles/Azul/LATAM (Seats.aero):** `PROVIDER_MODE=live`, `SEATS_AERO_API_KEY`, `SEATS_AERO_PRODUCTION_APPROVED=true` (após aprovação escrita para uso comercial; Pro `US$ 9,99/mês` em dev/pessoal).
  - **Cobertura Business/First saver (AwardClaw):** `PROVIDER_MODE=live`, `AWARDCLAW_API_KEY`, `AWARDCLAW_PRODUCTION_APPROVED=true` (Pro+ `US$ 15/mês`, confirmar termos comerciais).

---

## 4. Histórico de Preços e Confiança Estatística

- **Diagnóstico confirmado e corrigido:** Em `src/core/pricing.ts`, `priceLevel()` retornava `"normal"` quando havia menos de 4 amostras, transmitindo falsa sensação de normalidade estatística. Alteramos o tipo `PriceLevel` (`src/core/types.ts`) para incluir `"insuficiente"`, retornando `"insuficiente"` quando `n < 4` e anunciando `"poucos dados para comparar"` em `src/components/calendarLabels.ts`.
- **Evolução recomendada (sem ML prematuro):**
  1. Exibir na UI a **faixa típica (P25–P75)**, o número de amostras (`n`) e a idade da última coleta sempre que `n >= 8` (alinhado ao warning `INSUFFICIENT_HISTORY` já existente no `DealScoringEngine`).
  2. Segmentar estatísticas por `(origin, destination, cabin, month_of_year)` em `price_history_points` assim que o banco acumular 60–90 dias contínuos de coleta real.
  3. Somente após histórico denso (6+ meses), avaliar indicadores de tendência simples (variação 7d/30d) antes de considerar qualquer modelo preditivo.

---

## 5. Avaliação das Demais Oportunidades (4.1–4.9)

| Área | Diagnóstico atual no código | Decisão / Ação recomendada |
|---|---|---|
| **4.1 Comparador Dinheiro vs. Milhas** | `DealScoringEngine` já calcula CPM, PTAX, break-even e veredito; `/busca` agora recebe snapshots reais de milhas via `mergeAwards.ts`. | Curto prazo: exibir o veredito (`VALE MILHAS` / `VALE DINHEIRO` / `AGUARDAR`) e explicação de break-even diretamente nos cards de `/busca`. |
| **4.2 Otimizador de Transferências** | `src/core/miles/programs.ts` contém 9 rotas de transferência, todas com `verified: false`, cobrindo apenas 3 programas BR. | Curto prazo: auditar regras oficiais com URL/data de verificação e incluir programas internacionais (TAP, Iberia/Avios, Aeroplan, Flying Blue, AAdvantage). |
| **4.3 Mapa de Oportunidades** | `/explorar` já tem mapa interativo + split-view + Deal Drawer + filtros multi-IATA. | Médio prazo: adicionar filtro "com meu saldo de pontos" e camada visual de economia real em R$ / CPM no pin do mapa. |
| **4.4 Alertas Inteligentes** | Bot Telegram funcional com NL parser, dedupe e `/esquecer`. | Médio prazo: suportar gatilhos por CPM mínimo (`>= R$ 28/milheiro`), desconto percentual abaixo da mediana histórica e resumo semanal opcional. |
| **4.5 Férias Flexíveis** | `/ferias` já compara janelas flexíveis em dinheiro. | Médio prazo: incorporar resgates com milhas e badge de confiança estatística (`n` amostras) nos períodos sugeridos. |
| **4.6 Rotas Alternativas** | `/rotas` usa AirLabs (cota grátis limitada a 50 linhas sem paginação). | Médio/Longo prazo: sugerir aeroportos próximos e voos de posicionamento (ex.: `FLN → GRU → LIS`) comparando custo total + tempo de conexão. |
| **4.7 Carteira Inteligente** | `/simulador` já possui carteira local sem login bancário e sincroniza custo do milheiro. | Médio prazo: adicionar data de validade opcional por saldo com lembrete no Telegram (100% LGPD, entrada voluntária do usuário). |
| **4.8 Radar de Promoções** | Não há feed curado de bônus de transferência (Livelo/Esfera → programas). | Opcional / Médio prazo: cadastro curado (manual ou RSS/parceiro autorizado) integrado ao simulador de transferência, sempre com validade e fonte oficial. |
| **4.9 Exposição MCP futura** | Não existe servidor MCP próprio ainda. | Opcional / Longo prazo: expor um MCP read-only do Travel Vision (`/api/explore`, `/api/deals`, simulador CPM) após consolidar base de dados real em produção. |

---

## 6. Roadmap Priorizado de Implementação

| ID | Funcionalidade | Situação atual | Melhoria proposta | Benefício | Complexidade | Prioridade | Dependências | Custo operacional | Fase |
|---|---|---|---|---|---|---|---|---|---|
| **CR-01** | Arquitetura multi-provedor de milhas + ponte `/busca` | **Implementado** (`EconoMilha`, `AwardClaw`, `Seats.aero`, `CompositeAwardProvider`, `mergeAwards.ts`), aguardando credenciais | Contratar/aprovar 1+ credencial comercial (`EconoMilha` B2B ou `Seats.aero` aprovado) e ativar `PROVIDER_MODE=live` | Viabiliza resgates reais no `/explorar`, `/busca` e Telegram sem lock-in | Baixa (infra pronta; ação comercial) | Crítica | Credencial + aprovação comercial | `US$ 10–15/mês` (dev) ou contrato B2B | Correções críticas |
| **CR-02** | Nível `"insuficiente"` para baixa amostra no calendário | **Corrigido** em `src/core/pricing.ts`, `src/core/types.ts` e `calendarLabels.ts` | Garantir estilo visual neutro para `.lvl-insuficiente` e legenda explícita quando houver poucos dados | Elimina falsa classificação `"normal"` com `< 4` amostras | Baixa | Crítica | Nenhuma | Zero | Correções críticas |
| **CP-01** | Curadoria e verificação de rotas de transferência | **Implementado** (`programs.ts` + `sweetSpots.ts` curados com fontes oficiais, TAP/Avios/Flying Blue, Itaú, paridades reais e remoção da parceria encerrada Livelo→TAP) | Manter revisão periódica de lotes mínimos e paridades | Aumenta precisão da carteira e do explorador sem poluição visual | Baixa | Alta | Revisão periódica oficial | Zero | Curto prazo |
| **CP-02** | Badge de veredito e break-even nos cards de `/busca` | **Descartado por decisão de produto** | Manter cards de `/busca` limpos e sóbrios (público 30+ prefere interface sem excesso de selos) | Preserva clareza visual e posicionamento premium | — | Descartada | Diretriz de UX do produto | Zero | Descartadas |
| **CP-03** | Transparência estatística (P25–P75 + contagem `n` + idade) | `DealScoringEngine` emite `INSUFFICIENT_HISTORY`, mas UI detalha pouco a amostra | Exibir faixa típica P25–P75, número de amostras e última coleta no calendário e Deal Drawer | Eleva credibilidade ao nível Google Flights / KAYAK sem ML | Média | Alta | PostgreSQL acumulando histórico | Zero (PG existente) | Curto prazo |
| **CP-04** | Banco PostgreSQL gerenciado em produção + worker contínuo | Produção atual roda em fallback efêmero no Vercel | Provisionar PostgreSQL (Supabase/Neon) + rodar `scripts/worker.ts` contínuo (Railway/Fly/Render) | Histórico persistente real, alertas 24/7 e cache compartilhado | Média | Alta | Conta PG + host worker | `US$ 0–25/mês` (free/starter tiers) | Curto prazo |
| **MP-01** | Alertas inteligentes por CPM mínimo e queda percentual | Alertas hoje filtram por rota, cabine, preço/milhas máximos | Adicionar gatilhos por CPM mínimo (`R$/milheiro`) e `% abaixo da mediana histórica` no Bot Telegram | Alertas mais cirúrgicos e menos ruído para usuários avançados | Média | Média | CP-03 + CP-04 | Zero | Médio prazo |
| **MP-02** | Filtro "Com meus pontos" no `/explorar` e `/ferias` | Carteira existe no `/simulador` e compartilha custo do milheiro | Cruzar saldos da carteira + transferências verificadas para destacar destinos já resgatáveis hoje | Diferencial estilo PointsYeah preservando 100% de privacidade | Média | Média | CP-01 | Zero | Médio prazo |
| **MP-03** | Carteira com alertas opcionais de vencimento de pontos | Carteira local guarda saldos e custo médio, sem validade | Permitir data de expiração voluntária + lembrete via Telegram (sem login bancário) | Retenção recorrente e proteção contra perda de pontos | Média | Média | Bot Telegram em produção | Zero | Médio prazo |
| **MP-04** | Férias Flexíveis (`/ferias`) com milhas + confiança estatística | `/ferias` opera apenas em dinheiro | Integrar snapshots reais de milhas e indicar janelas com melhor CPM e confiança da amostra | Transforma `/ferias` em planejador híbrido único no BR | Média | Média | CR-01 + CP-03 | Zero | Médio prazo |
| **LP-01** | Rotas alternativas e voos de posicionamento | `/rotas` consulta AirLabs com cota gratuita parcial (50 linhas) | Combinar hubs próximos/posicionamento (`FLN → GRU → Europa`) comparando custo total, milhas e tempo | Resolve dor real de quem sai de aeroportos regionais do Brasil | Alta | Média | Plano AirLabs pago ou base schedules | `US$ 29–49/mês` (AirLabs pago) | Longo prazo |
| **LP-02** | Parcerias diretas / APIs Enterprise de milhas | Sem contrato direto com programas ou AwardTool/AwardWallet | Negociar parcerias de afiliados/dados com programas BR ou API Enterprise conforme tração | Estabilidade jurídica de longo prazo e cobertura total | Alta | Média | Tração de usuários + CNPJ | Sob contrato comercial | Longo prazo |
| **LP-03** | Tendências sazonais (6–12 meses de histórico próprio) | Série histórica ainda em formação | Agregar sazonalidade por rota/mês e indicar janelas historicamente melhores para emitir | Inteligência proprietária sem caixa-preta | Alta | Baixa | 6+ meses de dados em CP-04 | Storage PG incremental | Longo prazo |
| **OP-01** | Radar curado de promoções de transferência (bônus) | Inexistente | Feed curado com fonte oficial e validade, integrado à simulação de transferências | Aumenta precisão do custo real do milheiro em campanhas | Média | Opcional | CP-01 + curadoria editorial | Tempo de curadoria | Opcional |
| **OP-02** | Servidor MCP público read-only do Travel Vision | Inexistente | Expor consulta de oportunidades, CPM e alertas como MCP para agentes externos | Canal de distribuição nativo para ecossistema de IA | Média | Opcional | CR-01 + CP-04 | Infra API existente | Opcional |
| **DS-01** | Scraping autenticado em Smiles/LATAM/Azul/bancos | Proibido (`AGENTS.md` §2) | **Descartado** | — | — | Descartada | Viola ToS e LGPD | Risco jurídico elevado | Descartadas |
| **DS-02** | Usar tabelas fixas (`AwardSecrets` / mocks) como assento real | Descartado após PoC (`availability_checked: false`) | **Descartado** para disponibilidade (só serviria como guia educativo claramente rotulado) | — | — | Descartada | Quebra transparência central | — | Descartadas |
| **DS-03** | Machine Learning para previsão de preços agora | Sem base histórica densa | **Descartado no curto/médio prazo** — substituir por estatística descritiva transparente (CP-03 / LP-03) | — | Alta | Descartada | Meses de histórico | Custo de treino/manutenção | Descartadas |
