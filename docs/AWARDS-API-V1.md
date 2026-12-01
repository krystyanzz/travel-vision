# Travel Vision Awards API v1

API REST **Cache-First** voltada ao mercado brasileiro, construída diretamente sobre o PostgreSQL (`Neon`), enriquecida com:
- Expansão automática de regiões e áreas metropolitanas (`SAO`, `RIO`, `BRA`, `EUR`, `USA`, `SUL`, `NORDESTE`, `CAR`, `ASIA`, `ME`);
- Motor oficial de **CPM (`R$/milheiro`)**, **Veredito (`MILES | CASH | HOLD`)**, **Deal Score (`0–100`)** e **PTAX oficial do BCB**;
- **Caminhos de transferência de bancos brasileiros** (`Livelo`, `Esfera`, `C6 Átomos`, `Itaú`) com paridade verificada e pontos necessários já calculados;
- Autenticação via **API Key (SHA-256 + `timingSafeEqual`)**, rate limit por minuto (RPM) e cota diária persistida no PostgreSQL (`api_clients` + `api_client_usage`).

---

## 1. Autenticação

Envie sua chave em qualquer um dos cabeçalhos abaixo:

```http
Authorization: Bearer tv_live_...
```
ou
```http
X-API-Key: tv_live_...
```

### Criar uma nova API Key no Neon
```bash
npm run api:key -- --name "Meu App" --plan pro
```
Planos disponíveis:
- `free`: 30 req/min · 500 req/dia
- `pro`: 120 req/min · 5.000 req/dia
- `partner`: 300 req/min · 50.000 req/dia

Cabeçalhos de cota devolvidos em todas as respostas autenticadas:
- `X-RateLimit-Limit-Daily`
- `X-RateLimit-Remaining-Daily`
- `X-RateLimit-Reset`

---

## 2. Endpoints

### `GET /api/v1/health` *(público)*
Verifica saúde do banco, capacidades das fontes licenciadas ativas, total de rotas monitoradas e regiões suportadas.

### `GET /api/v1/availability` *(autenticado)*
Busca ofertas em cache com paginação keyset (`cursor`), expansão de regiões e enriquecimento de transferência bancária BR.

**Parâmetros principais:**
- `origins`: códigos IATA, metros ou regiões separados por vírgula (ex.: `SAO`, `GRU,GIG`, `BRA`)
- `destinations`: códigos IATA, metros ou regiões (ex.: `EUR`, `LIS,MAD`, `USA`)
- `mode`: `award` *(padrão)* \| `cash` \| `both`
- `cabin`: `economy` \| `premium_economy` \| `business` \| `first`
- `programs`: lista separada por vírgula (ex.: `smiles,latam_pass,avios,tap`)
- `departFrom` / `departTo`: datas `YYYY-MM-DD`
- `maxMiles`, `directOnly=true`, `minSeats=2`, `minDealScore=70`, `verdict=MILES`, `userCpmCostBrl=18.5`
- `limit` (1..100, padrão 25), `cursor`

**Exemplo:**
```bash
curl -H "Authorization: Bearer $TV_API_KEY" \
  "https://travel-vision.vercel.app/api/v1/availability?origins=SAO&destinations=EUR&cabin=business&mode=award&maxMiles=120000"
```

### `GET /api/v1/calendar` *(autenticado)*
Matriz diária estilo calendário combinando o menor resgate em milhas + menor tarifa em dinheiro por data, já com veredito, Deal Score e bancos brasileiros elegíveis.

**Parâmetros obrigatórios:** `origins`, `destinations`  
**Opcionais:** `cabin`, `programs`, `departFrom`, `departTo`, `directOnly`, `minSeats`, `userCpmCostBrl`

```bash
curl -H "Authorization: Bearer $TV_API_KEY" \
  "https://travel-vision.vercel.app/api/v1/calendar?origins=GRU&destinations=LIS&cabin=business&departFrom=2027-02-01&departTo=2027-03-31"
```

### `GET /api/v1/routes` *(autenticado)*
Lista as rotas monitoradas pelo scheduler (`FOR UPDATE SKIP LOCKED`), seus status de coleta (`OK`, `NO_RESULTS`, `PROVIDER_ERROR`), prioridades e próximo refresh agendado.

---

## 3. Alimentando com Fontes Licenciadas de Milhas

A camada de ingestão segue o **Adapter Pattern** em `src/core/providers/award/` (`CompositeAwardProvider`). Para começar a popular o Neon com assentos reais em milhas:
1. Configure a chave do provedor licenciado contratado (`ECONOMILHA_API_KEY` para programas brasileiros e/ou `SEATS_AERO_API_KEY` + `SEATS_AERO_PRODUCTION_APPROVED=true` / `AWARDCLAW_API_KEY`) na Vercel e nos Secrets do GitHub Actions.
2. Defina `AWARD_PROVIDER=composite` (ou `economilha` / `seats_aero`).
3. Ative os secrets do workflow `.github/workflows/monitoring-worker.yml` para executar `npm run worker:scheduler -- --once` a cada 30 minutos.
