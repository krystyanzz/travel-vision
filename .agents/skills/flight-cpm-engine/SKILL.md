---
name: flight-cpm-engine
description: Motor oficial de cálculo de CPM (R$/milheiro), conversão cambial de taxas de embarque, veredito (MILES | CASH | HOLD) e Deal Score determinístico (0 a 100) do projeto travel-vision. Carregue SEMPRE antes de implementar ou alterar comparações dinheiro vs. milhas, ranking de ofertas, regras de alerta ou badges de decisão.
---

# Flight CPM & Deal Score Engine (`travel-vision`)

Esta skill define a especificação matemática, determinística e auditável do motor de inteligência financeira do `travel-vision` (`src/core/cpm/`). Nenhum componente de backend, bot ou UI deve recalcular CPM, veredito ou Deal Score com fórmulas paralelas divergentes.

## Quando usar

- Implementar ou evoluir `src/core/cpm/*` (cálculo de CPM, veredito, Deal Score, breakdown).
- Integrar métricas de oportunidade em `/api/v2/search`, `/api/v2/calendar` e no avaliador de alertas (`src/core/alerts/`).
- Exibir badges de veredito (`VALE MILHAS` / `VALE DINHEIRO` / `AGUARDAR`) e pontuação `0–100` na UI ou nas mensagens do Bot do Telegram.
- Escrever testes unitários determinísticos (Vitest) para o motor financeiro.

---

## 1. Fórmula Oficial do Valor do Milheiro (CPM)

Dada uma oferta em milhas (`miles > 0`, `award_taxes_brl >= 0`) comparada à menor tarifa em dinheiro equivalente (mesma rota, mesma data e mesma cabine) já convertida para BRL (`cash_price_brl > 0`):

```text
cpm_achieved_brl = (cash_price_brl - award_taxes_brl) / (miles / 1000)
```

### Métricas Derivadas

Usando `reference_cpm_brl` (custo pessoal informado pelo usuário em `user_cpm_cost_brl`, ou o valor de referência padrão do programa na seção 2):

```text
award_effective_cost_brl = (miles / 1000) * reference_cpm_brl + award_taxes_brl
savings_brl              = cash_price_brl - award_effective_cost_brl
savings_pct              = (savings_brl / cash_price_brl) * 100
tax_ratio                = award_taxes_brl / cash_price_brl
```

### Regras de Precisão e Validação
1. **Arredondamento:** Manter precisão em ponto flutuante durante cálculos intermediários e aplicar `round2(n) = Math.round((n + Number.EPSILON) * 100) / 100` apenas na saída final e antes de persistir em `numeric(12,2)` / `numeric(10,2)`.
2. **Entradas inválidas:**
   - Se `miles <= 0` ou `cash_price_brl <= 0`: retornar `cpmAchievedBrl = null`, `verdict = "HOLD"`, `reason = "INVALID_INPUT"`.
   - Se `award_taxes_brl >= cash_price_brl`: `cpmAchievedBrl <= 0` (emissão destrói valor) → forçar `verdict = "CASH"`.

---

## 2. Valores de Referência por Programa (Benchmark `R$/milheiro`)

Valores padrão conservadores para o mercado brasileiro quando o usuário não informa seu custo próprio do milheiro (`user_cpm_cost_brl`). Devem residir em constante centralizada (`PROGRAM_CPM_BENCHMARKS` em `src/core/cpm/benchmarks.ts`) com possibilidade de override por carteira/alerta.

| Slug Canônico (`program`) | Programa | Benchmark Padrão (`R$/1k`) | Faixa "Ótimo" (`>= R$/1k`) | Faixa "Achado Raro" (`>= R$/1k`) | Observações |
|---|---|---:|---:|---:|---|
| `smiles` | Smiles (GOL) | **R$ 17,50** | R$ 26,00 | R$ 35,00 | Alta liquidez em promoções de transferência 80%–100%. |
| `latam_pass` | LATAM Pass | **R$ 26,00** | R$ 36,00 | R$ 48,00 | Milheiro mais valorizado no BR; bônus menores (30%–40%). |
| `azul_fidelidade` | Azul Fidelidade | **R$ 19,00** | R$ 28,00 | R$ 38,00 | Referência para Azul Pelo Mundo e doméstico. |
| `aeroplan` | Air Canada Aeroplan | **R$ 65,00** | R$ 95,00 | R$ 130,00 | Programa internacional (tabela por distância + parceiros Star Alliance). |
| `avios` | Avios (Iberia / BA / Qatar / Aer Lingus) | **R$ 55,00** | R$ 85,00 | R$ 115,00 | Agrupa `iberia`, `british_airways`, `qatar_avios` via paridade 1:1. |
| `tap` | TAP Miles&Go | **R$ 42,00** | R$ 65,00 | R$ 85,00 | Programas secundários suportados por parceiros Seats.aero. |
| `flyingblue` | Air France / KLM Flying Blue | **R$ 58,00** | R$ 90,00 | R$ 120,00 | Tarifação dinâmica + Promo Rewards mensais. |
| `aadvantage` | American Airlines AAdvantage | **R$ 70,00** | R$ 110,00 | R$ 145,00 | Alta valorização em executiva para EUA/Europa/Ásia. |
| `united` / `lifemiles` | United MileagePlus / LifeMiles | **R$ 60,00** | R$ 95,00 | R$ 125,00 | Sem repasse de YQ na maioria das emissões parceiras. |
| *fallback* | Outro programa | **R$ 25,00** | R$ 40,00 | R$ 55,00 | Aplicado apenas se slug não constar na tabela. |

> **Aliasing de Avios:** Os provedores podem retornar `iberia`, `ba`, `british_airways`, `qatar`, `aerlingus` ou `avios`. Normalizar o grupo de benchmark para `avios` preservando o `program` emissor original no snapshot.

---

## 3. Tratamento Obrigatório de Moeda nas Taxas (`award_taxes`)

APIs de resgate (como Seats.aero Partner API) frequentemente retornam taxas de embarque e combustível (`YQ`/`YR`) em **USD**, **EUR**, **CAD** ou **GBP**, enquanto tarifas cash locais vêm em **BRL**.

1. **Proibido misturar moedas:** Nunca executar `cash_price - award_taxes` antes de converter ambos para a mesma moeda base (**BRL**).
2. **Fonte única de câmbio:** Utilizar a última cotação oficial registrada em `fx_rates` (PTAX do Banco Central do Brasil, boletim `Fechamento` preferencial, taxa `sell`).
3. **Sem cotação = sem chute:** Se `taxes_currency !== "BRL"` e não houver cotação válida em `fx_rates` (ou cotação com mais de `7 dias` corridos):
   - **Nunca** usar câmbio hardcoded ou aproximado.
   - Retornar `cpmAchievedBrl = null`, `verdict = "HOLD"`, `warnings: ["MISSING_OR_STALE_FX_RATE"]`.
4. **Rastreabilidade obrigatória:** Sempre devolver na resposta e salvar no snapshot:
   - `taxesOriginal: { amount, currency }`
   - `taxesBrl`
   - `fxRateUsed` e `fxQuotedAt` (`null` quando moeda original já for `BRL`).
5. **Unidades da API:** Atenção especial à Seats.aero Partner API, onde alguns campos de taxa chegam em **centavos inteiros** (ex.: `6816` → `68.16`). A conversão de centavos para decimal acontece na borda do `SeatsAeroPartnerProvider`, nunca dentro do motor de CPM.

---

## 4. Regras de Veredito e Precedência (`MILES` | `CASH` | `HOLD`)

O veredito técnico retornado pela API e persistido no PostgreSQL usa estritamente os valores canônicos `MILES`, `CASH` ou `HOLD`, avaliados **nesta ordem exata de precedência** (evitando conflito quando um par defasado também tem taxa alta):

1. **Entrada inválida (`miles <= 0` ou `cash_price_brl <= 0`):** → **`HOLD`** (`reason: "INVALID_INPUT"`).
2. **Moeda estrangeira sem PTAX válida (`> 7 dias` ou ausente):** → **`HOLD`** (`reason: "MISSING_OR_STALE_FX_RATE"`).
3. **Ausência de referência cash ou par temporalmente defasado (`|cash.observedAt - award.observedAt| > 48h`):** → **`HOLD`** (`reason: "MISSING_CASH_REFERENCE"` ou `"STALE_COMPARISON_PAIR"`). *Precedência estrita sobre `CASH`/`MILES`: nunca emitir recomendação definitiva com cotação obsoleta.*
4. **Taxas abusivas ou emissão destrutiva (`tax_ratio >= 0.55` ou `cpm_achieved_brl <= 0`):** → **`CASH`** (`VALE DINHEIRO`).
5. **Eficiência acima do limiar superior (`cpm_achieved_brl >= reference_cpm_brl * 1.08`):** → **`MILES`** (`VALE MILHAS`).
6. **Eficiência abaixo do limiar inferior (`cpm_achieved_brl <= reference_cpm_brl * 0.92`):** → **`CASH`** (`VALE DINHEIRO`).
7. **Zona de indiferença (`0.92 < cpm_achieved_brl / reference_cpm_brl < 1.08`):** → **`HOLD`** (`AGUARDAR / EMPATE`).

| Veredito Canônico | Label PT-BR (UI / Telegram) | Significado |
|---|---|---|
| **`MILES`** | `VALE MILHAS` | Emissão com milhas supera o custo de referência com margem segura (`>= +8%`) e taxas justas (`< 55%`). |
| **`CASH`** | `VALE DINHEIRO` | Pagar em dinheiro é mais vantajoso (`<= -8%` vs. benchmark) ou as taxas anulam o valor das milhas. |
| **`HOLD`** | `AGUARDAR / EMPATE` | Empate técnico (`±8%`) ou dados insuficientes/defasados (`> 48h` / sem PTAX / sem cash). |

### Regras de Desempate
- Se `verdict === "HOLD"` por zona de indiferença (`±8%`) e o usuário informar que possui milhas prestes a expirar (`milesExpiringSoon = true`), exibir nota auxiliar sugerindo emissão em milhas, mantendo o `verdict` estrutural como `"HOLD"`.
- Oferta **apenas em dinheiro** (sem award na rota/data): `verdict = "CASH"` quando `deal_score >= 65`, ou `verdict = "HOLD"` quando o preço estiver acima da mediana histórica (`deal_score < 65`).

---

## 5. Algoritmo Determinístico do Deal Score (0 a 100)

O `dealScore` é sempre inteiro no intervalo `[0, 100]`, determinístico para a mesma entrada (relógio injetável `now`), e acompanhado do objeto `scoreBreakdown`:

```text
deal_score = clamp(0, 100, round(S_cpm + S_hist + S_qual + S_avail - Penalties))
```

### 5.1 Componentes para Oferta em Milhas (`kind = "award"`)

1. **`S_cpm` — Eficiência de CPM (0 a 45 pontos):**
   Seja `r = cpm_achieved_brl / reference_cpm_brl`:
   - `r <= 0.75` → `0`
   - `0.75 < r <= 1.00` → interpolação linear `0 → 15`
   - `1.00 < r <= 1.50` → interpolação linear `15 → 32`
   - `1.50 < r <= 2.25` → interpolação linear `32 → 45`
   - `r > 2.25` → `45`
   - Sem referência cash (`cpm_achieved_brl === null`): `S_cpm` cai para `0` e os 45 pts não são inflados; aplica-se cap máximo de `65` ao score final até existir comparação cash.

2. **`S_hist` — Desconto vs. Histórico da Rota/Cabine (0 a 25 pontos):**
   Calculado sobre amostras dos últimos 90 dias (`fare_snapshots` da mesma `route_id`, `cabin`, `kind`):
   - Se `sampleCount < 8` (histórico insuficiente): atribuir valor neutro **`12 pts`** e emitir warning `INSUFFICIENT_HISTORY`.
   - Caso contrário, com mediana `p50` e decil `p10`:
     - `miles <= p10` → `25`
     - `p10 < miles <= p50` → interpolação linear `25 → 13`
     - `p50 < miles <= p50 * 1.25` → interpolação linear `13 → 0`
     - `miles > p50 * 1.25` → `0`

3. **`S_qual` — Qualidade do Itinerário (0 a 20 pontos):**
   - `stops === 0` (voo direto): **`20 pts`**
   - `stops === 1` e `durationMin <= minRouteDurationMin * 1.35`: **`13 pts`**
   - `stops === 1` (conexão longa ou duração ausente): **`8 pts`**
   - `stops >= 2`: **`3 pts`**

4. **`S_avail` — Confiança & Disponibilidade (0 a 10 pontos):**
   - `availability === "confirmed"` e `seatsAvailable >= 2`: **`10 pts`**
   - `availability === "confirmed"` e `seatsAvailable === 1`: **`8 pts`**
   - `availability === "cached"` (observado `< 2h`): **`6 pts`**
   - `availability === "unconfirmed"`: **`4 pts`**
   - `availability === "mock"`: **`5 pts`** (sempre sinalizado com `isSynthetic: true`)

5. **`Penalties` (0 a 20 pontos de dedução):**
   - Taxas elevadas: `0.25 <= tax_ratio < 0.40` → `-5 pts`; `0.40 <= tax_ratio < 0.55` → `-12 pts`; `tax_ratio >= 0.55` → `-20 pts`.
   - Cabine mista com trecho principal em econômica quando busca foi `business`/`first`: `-15 pts`.

### 5.2 Componentes para Oferta em Dinheiro (`kind = "cash"`)

Quando avaliando uma tarifa puramente em dinheiro:
- **`S_hist` ampliado (0 a 70 pontos):** posição do `cash_brl` frente a `p10`, `p50` e `p75` dos últimos 90 dias em `fare_snapshot_history`:
  - Se `sampleCount < 8`: valor neutro **`35 pts`** + warning `INSUFFICIENT_HISTORY`.
  - Se `cash_brl <= p10` → **`70 pts`**.
  - Se `p10 < cash_brl <= p50` → interpolação linear **`70 → 40 pts`**.
  - Se `p50 < cash_brl <= p75` → interpolação linear **`40 → 18 pts`**.
  - Se `p75 < cash_brl <= p75 * 1.20` → interpolação linear **`18 → 0 pts`**.
  - Se `cash_brl > p75 * 1.20` → **`0 pts`**.
- **`S_qual` (0 a 20 pontos):** mesma régua de escalas e duração.
- **`S_avail` (0 a 10 pontos):** mesma régua de disponibilidade/frescor.

### 5.3 Faixas de Classificação (Label)

| Score | Classificação (`dealLabel`) | Comportamento Recomendado |
|---|---|---|
| `85–100` | `Achado Raro` | Disparo prioritário no Telegram + destaque na busca. |
| `70–84` | `Ótima Oportunidade` | Elegível ao threshold padrão de alertas (`min_deal_score = 70`). |
| `50–69` | `Bom Negócio` | Exibição normal positiva. |
| `0–49` | `Preço Comum` | Sem destaque de oportunidade. |

---

## 6. Exemplo Numérico de Referência (Golden Test Case)

- **Rota:** `GRU → LIS` · Executiva (`business`) · Voo direto (`stops = 0`, `575 min`)
- **Cash:** `R$ 8.950,00` (`google_flights_searchapi`, `observedAt` há 10 min)
- **Award:** `92.000 milhas` Smiles (`reference = R$ 17,50`), taxas `EUR 68,16`, PTAX EUR venda = `6,0522` → `award_taxes_brl = R$ 412,52`
- **Cálculo:**
  - `cpm_achieved_brl = (8950 - 412.52) / 92 = R$ 92,80`
  - `r = 92.80 / 17.50 = 5.30 >= 2.25` → `S_cpm = 45`
  - `tax_ratio = 412.52 / 8950 = 0.046 (< 0.25)` → `Penalties = 0`
  - `verdict = "MILES"` (`VALE MILHAS`)
  - Com histórico `p10 = 90k`, `p50 = 135k` (`S_hist = 24`), direto (`S_qual = 20`), confirmado 2 assentos (`S_avail = 10`) → **`dealScore = 99` (`Achado Raro`)**.

## 7. Checklist Obrigatório de Testes (`src/core/cpm/*.test.ts`)

1. Golden test para cada programa (`smiles`, `latam_pass`, `azul_fidelidade`, `aeroplan`, `avios`).
2. Override de `user_cpm_cost_brl` alterando veredito de `MILES` para `CASH`.
3. Taxas em USD/EUR convertidas via PTAX vs. ausência de PTAX retornando `HOLD` + `MISSING_OR_STALE_FX_RATE`.
4. Taxa abusiva (`>= 55%` do cash) forçando `CASH` mesmo com poucas milhas.
5. Zona de empate (`±8%`) retornando `HOLD`.
6. Histórico insuficiente (`< 8` amostras) aplicando pontuação neutra sem NaN/Infinity.
7. Determinismo absoluto com relógio injetável `now: () => Date`.
