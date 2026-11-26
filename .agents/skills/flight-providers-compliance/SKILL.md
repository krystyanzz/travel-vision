---
name: flight-providers-compliance
description: Regras obrigatórias de conformidade (LGPD, ToS, zero scraping autenticado), Adapter Pattern (BaseAwardProvider, BaseCashProvider, MockFlightProvider), arquitetura Cache-First e separação rígida entre NO_RESULTS e PROVIDER_ERROR no projeto travel-vision. Carregue SEMPRE antes de criar ou alterar qualquer provider, worker de coleta ou integração externa.
---

# Flight Providers & Compliance (`travel-vision`)

Esta skill governa toda a camada de aquisição de dados (`src/core/providers/` e `src/core/scheduler/`) para garantir operação 100% ética, legal, aderente à LGPD e resiliente a falhas de APIs externas.

## Quando usar

- Criar ou alterar qualquer adaptador de passagens em milhas (`BaseAwardProvider`) ou dinheiro (`BaseCashProvider`).
- Implementar ou testar `MockFlightProvider` para dev/CI/staging.
- Implementar scheduler Cache-First, controle de cota, backoff exponencial, circuit breaker ou tratamento de erros de provedores.
- Revisar PRs que toquem coleta de dados, variáveis de ambiente ou dados de usuários do Telegram.

---

## 1. Regras Invioláveis de Conformidade (Zero Exceções)

1. **ZERO Scraping Autenticado:**
   - **Proibido** automatizar login (Playwright, Puppeteer, Selenium, HTTP com cookies de sessão) em sites de companhias aéreas, programas de fidelidade (Smiles, LATAM Pass, Azul, TAP, Aeroplan, Avios, etc.), bancos ou OTAs.
   - **Proibido** solicitar, coletar, trafegar ou armazenar senhas, CPF, tokens OAuth de conta pessoal de fidelidade, dados bancários ou cookies de terceiros.
2. **ZERO Evasão de Proteções & Respeito aos ToS:**
   - **Proibido** contornar CAPTCHA, Cloudflare/WAF, fingerprinting anti-bot ou limites de requisições (rate limits).
   - Todo provedor deve respeitar estritamente `Retry-After`, tetos diários (`dailyLimit`) e limites por minuto (`requestsPerMinute`).
3. **Enforcement em Tempo de Compilação e Execução:**
   - A interface `ProviderComplianceMeta` declara `requiresUserCredentials: false` (tipo literal `false`).
   - O registro de provedores executa `assertCompliance(provider)` antes de qualquer chamada: bloqueia imediatamente qualquer adaptador com `accessMethod === "browser_automation"` ou `complianceStatus === "blocked"`.
4. **Conformidade LGPD (Lei nº 13.709/2018):**
   - Tabelas de tarifas (`routes`, `fare_snapshots`, `fx_rates`) **nunca** contêm PII (dados pessoais).
   - Para o Bot do Telegram (`telegram_links`, `alert_rules`, `sent_notifications`), coletar apenas o estritamente necessário (`telegram_chat_id`, `telegram_username` opcional, preferências e `consent_accepted_at`).
   - Garantir revogação e eliminação em cascata (`ON DELETE CASCADE`) imediata via `/esquecer` e `DELETE /api/v2/telegram/unlink`.
5. **Segregação Estrita de Dados Sintéticos (Mocks):**
   - `MockFlightProvider` deve **sempre** emitir `availability: "mock"` e `isSynthetic: true`.
   - Em `NODE_ENV === "production"`, `MockFlightProvider` é **desabilitado automaticamente** (lança `PROVIDER_ERROR` com `POLICY_BLOCKED` se invocado, salvo `ALLOW_MOCK_PROVIDERS === "true"` em staging isolado com banner explícito na UI).

---

## 2. Adapter Pattern Obrigatório

Toda fonte de dados deve herdar de uma das classes-base abstratas em `src/core/providers/base.ts` e devolver apenas modelos normalizados (`NormalizedAwardFare` / `NormalizedCashFare`).

### 2.1 Hierarquia de Classes-Base

```ts
export type ProviderResultStatus = "OK" | "NO_RESULTS" | "PROVIDER_ERROR";

export type ProviderErrorCode =
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "QUOTA_EXCEEDED"
  | "TIMEOUT"
  | "UPSTREAM_5XX"
  | "NETWORK_ERROR"
  | "SCHEMA_MISMATCH"
  | "POLICY_BLOCKED"
  | "NOT_CONFIGURED";

export type ProviderFetchResult<T> =
  | {
      status: "OK";
      providerId: string;
      fares: T[];
      apiCallsUsed: number;
      rateLimitRemaining?: number;
      partial: boolean;
      fetchedAt: string;
    }
  | {
      status: "NO_RESULTS";
      providerId: string;
      fares: [];
      apiCallsUsed: number;
      rateLimitRemaining?: number;
      /** true somente quando o provedor cobriu integralmente o escopo consultado (permite invalidar cache antigo desse escopo). */
      complete: boolean;
      fetchedAt: string;
      note?: string;
    }
  | {
      status: "PROVIDER_ERROR";
      providerId: string;
      errorCode: ProviderErrorCode;
      message: string;
      retryable: boolean;
      retryAfterSec?: number;
      apiCallsUsed: number;
      fetchedAt: string;
    };
```

#### `BaseAwardProvider`
- **Responsabilidade:** Normalizar disponibilidade de resgate com milhas, validando campos obrigatórios com Zod, aplicando timeout (`AbortSignal`), medição de `apiCallsUsed` e mapeamento de erros para `ProviderFetchResult<NormalizedAwardFare>`.
- **Implementação oficial:** `SeatsAeroPartnerProvider` (`src/core/providers/award/seatsAero.ts`):
  - Integração via **Seats.aero Partner API** (`Partner-Authorization: <SEATS_AERO_API_KEY>`).
  - Endpoints suportados: `Cached Search` (`/partnerapi/search`), `Bulk Availability` e detalhamento `Trips` (`/partnerapi/trips/{id}`).
  - Converte centavos de taxas para decimal na borda, mapeia programas (`smiles`, `azul_fidelidade`, `aeroplan`, `avios`, `tap`, `flyingblue`, `aadvantage`, `united`, `lifemiles`) e preserva `seatsAvailable` por cabine (`Y/W/J/F`).
  - Respeita `SEATS_AERO_DAILY_CALLS` e paginação `cursor`.

#### `BaseCashProvider`
- **Responsabilidade:** Normalizar tarifas em dinheiro (só ida, ida e volta ou calendário mensal) em `ProviderFetchResult<NormalizedCashFare>`.
- **Implementações oficiais:**
  - `GoogleFlightsHostedProvider` (`src/core/providers/cash/googleFlights.ts`): APIs hospedadas licenciadas selecionadas por `CASH_PROVIDER_DRIVER`:
    - `searchapi` (SearchApi Google Flights)
    - `serpapi` (SerpApi Google Flights — evoluindo o adaptador v1)
    - `flightpowers` (FlightPowers API)
  - `TravelpayoutsCashProvider` (`src/core/providers/cash/travelpayouts.ts`): complemento de baixo custo para calendários anuais e Férias Flexíveis.

#### `MockFlightProvider`
- **Localização:** `src/core/providers/mock/mockFlightProvider.ts` (expõe `.award` estendendo `BaseAwardProvider` e `.cash` estendendo `BaseCashProvider`).
- **Comportamento:**
  - Determinístico por seed (`hash(origin|destination|date|cabin|program)`): mesmos inputs produzem sempre os mesmos voos nos testes e no desenvolvimento local.
  - Simula cenários reais: voos diretos e com escala, variação sazonal em BRL, taxas em EUR/USD para testar PTAX, janelas `MILES` (sweet spot executiva), janelas `CASH`, janelas `HOLD`, cenários de `NO_RESULTS` (ex.: código IATA `ZZZ` ou data específica de teste) e simulação controlada de `PROVIDER_ERROR` em testes de resiliência.
  - Sempre retorna `availability: "mock"` e `isSynthetic: true`.

---

## 3. Separação Rígida: `NO_RESULTS` vs. `PROVIDER_ERROR`

Esta distinção é **crítica** para evitar falsos alarmes, desperdício de cota e degradação do cache:

| Cenário | Classificação Obrigatória | Efeito no Scheduler & Banco | Efeito na UI / Bot |
|---|---|---|---|
| API retornou `200 OK` com lista vazia ou mensagem explícita `"no results"` / `"hasn't returned any results"` | **`NO_RESULTS`** | **NÃO** incrementa `consecutive_failures`. Atualiza `last_*_fetched_at` e agenda próximo refresh com **cache negativo** (TTL normal ou mínimo 1h) para não martelar a cota. | Exibe *"Sem voos encontrados nesta data para esta fonte"* com horário da verificação. |
| HTTP `401`/`403`, `429`, `5xx`, timeout de rede, DNS, JSON malformado, falha de schema Zod ou cota diária esgotada | **`PROVIDER_ERROR`** | **Incrementa** `consecutive_failures`, grava `last_error`, aplica **backoff exponencial** (`ttl * min(8, 2^failures)`) ou respeita `retryAfterSec`. **NUNCA apaga nem invalida imediatamente snapshots válidos existentes** (serve stale com aviso). | Mantém último dado em cache (se houver) com selo *"Fonte temporariamente indisponível — exibindo último registro"*. |
| Chave de API ausente no `.env.local` | **`PROVIDER_ERROR`** (`NOT_CONFIGURED`, `retryable: false`) | Pula agendamento sem backoff barulhento; exibe como `nao_configurada` em `/api/v2/admin/providers`. | Exibe status de modalidade `sem_fonte` (ou usa `MockFlightProvider` apenas em dev quando habilitado). |

### Regras Anti-Corrupção de Cache
- Um `PROVIDER_ERROR` **jamais** pode sobrescrever `fare_snapshots` existentes com array vazio.
- Um `NO_RESULTS` só marca snapshots anteriores daquela `(route_id, provider_id, depart_date)` como `is_active = false` quando **`complete === true`** (coleta completa confirmada para o escopo exato consultado); quando `complete === false`, o cache existente permanece preservado.

---

## 4. Estratégia Cache-First

1. **Zero chamadas externas no caminho crítico de leitura:**
   - `GET /api/v2/search` e `GET /api/v2/calendar` leem **exclusivamente** de `fare_snapshots` no PostgreSQL.
   - Retornam imediatamente `cache.status`: `"fresh"` | `"stale"` | `"miss"`.
2. **Stale-While-Revalidate (SWR):**
   - Se `stale` ou `miss`, a rota é marcada/priorizada em `routes` (`next_*_refresh_at = now()`, respeitando cooldown mínimo de `15 min`), e o worker executa a coleta em background.
3. **TTL Dinâmico:**
   - Curto prazo (`<= 14 dias`) ou rotas com `>= 3` alertas ativos: `15 min`.
   - Médio prazo (`15–60 dias`) ou `1–2` alertas ativos: `30 min` (award) / `60 min` (cash).
   - Padrão (`61–180 dias`): `3 h` (award) / `6 h` (cash).
   - Longo prazo (`> 180 dias`, sem alertas): `12 h` (award) / `24 h` (cash).
4. **Budget Guard (Cota Diária):**
   - Ao atingir `90%` do teto diário do provedor, suspender varredura de rotas `tier >= 2` e reservar os `10%` restantes apenas para rotas `tier = 0` (alertas ativos / curto prazo).
   - Ao atingir `100%`, retornar `PROVIDER_ERROR` (`QUOTA_EXCEEDED`, `retryable: false` até 00:00 UTC) sem fazer a chamada HTTP.

---

## 5. Checklist de Revisão Antes de Merge

- [ ] Nenhum login automatizado, scraping autenticado ou bypass anti-bot no diff.
- [ ] `ProviderComplianceMeta` preenchido com `requiresUserCredentials: false` e `termsUrl` válido.
- [ ] Respostas de API externa validadas com Zod; payloads malformados viram `PROVIDER_ERROR` (`SCHEMA_MISMATCH`).
- [ ] Testes unitários (Vitest) com `fetch` mockado cobrindo explicitamente os 3 ramos: `OK`, `NO_RESULTS` e `PROVIDER_ERROR` (`401`, `429` com `Retry-After`, `500`, timeout).
- [ ] `MockFlightProvider` bloqueado quando `NODE_ENV === "production"` sem `ALLOW_MOCK_PROVIDERS=true`.
