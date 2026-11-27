# Como ligar milhas ao vivo (Seats.aero) e Executiva/Primeira em dinheiro

Este guia mostra, passo a passo, como conectar as fontes ao vivo do `/explorar`:

| Fonte | O que libera | Variável | Custo de cota |
|---|---|---|---|
| **Travelpayouts** | Econômica em dinheiro, em massa | `TRAVELPAYOUTS_TOKEN` | Gratuito (afiliados) |
| **Seats.aero Partner API** | Milhas + taxas + assentos em **todas as cabines** (Econômica, Premium, Executiva e Primeira) e em dezenas de programas (Smiles, Azul, Aeroplan, AAdvantage, Flying Blue, United, LifeMiles, Qatar/Avios…) | `SEATS_AERO_API_KEY` | Teto diário `SEATS_AERO_DAILY_CALLS` (padrão 200) |
| **SerpApi ou SearchApi** (Google Flights) | Tarifa em dinheiro de **Executiva / Premium / Primeira**, sob demanda | `SERPAPI_API_KEY` **ou** `SEARCHAPI_API_KEY` | `SERPAPI_DAILY_CALLS` (padrão 8) para SerpApi; limite fixo de 8/dia na SearchApi |

> **Nada é inventado.** Sem a chave de uma fonte, o `/explorar` mostra um aviso honesto e as
> **tabelas oficiais de referência** (sweet spots), sempre rotuladas como “não é disponibilidade ao vivo”.

---

## 1. Obter a chave da Seats.aero

1. Crie uma conta em <https://seats.aero> e assine o plano **Pro** (é o plano que libera a Partner API).
2. Nas configurações da conta, abra a área de **API** e gere a sua chave da Partner API.
3. Guarde a chave: ela vai somente no servidor (nunca em variáveis `NEXT_PUBLIC_*`, nunca no Git).

**Uso permitido:** a chave Pro é para **uso pessoal**. Em `NODE_ENV=production` o app **bloqueia** a Seats.aero
(`POLICY_BLOCKED`) até existir aprovação comercial **por escrito** da Seats.aero — só então defina
`SEATS_AERO_PRODUCTION_APPROVED=true`. Termos: <https://seats.aero/terms>.

## 2. (Opcional) Chave para Executiva/Primeira em dinheiro

Escolha **uma** das duas (com as duas, a SerpApi tem preferência):

- **SerpApi:** crie a conta e copie a chave em <https://serpapi.com/manage-api-key> → `SERPAPI_API_KEY`.
- **SearchApi:** crie a conta em <https://www.searchapi.io> e copie a chave → `SEARCHAPI_API_KEY`.

Com o Travelpayouts ativo, o app entra em **modo híbrido**: Travelpayouts continua cobrindo a Econômica em massa
(sem gastar cota) e o Google Flights hospedado só é chamado **sob demanda** quando você filtra Executiva, Premium ou
Primeira **com um destino definido**.

## 3. Preencher o `.env.local`

No arquivo `.env.local` na raiz do projeto (ele é ignorado pelo Git):

```bash
PROVIDER_MODE=live

# Dinheiro — Econômica em massa (explicitando driver para não herdar mock do .env.example)
CASH_PROVIDER_DRIVER=travelpayouts
TRAVELPAYOUTS_TOKEN=seu_token_travelpayouts

# Milhas ao vivo — todas as cabines
SEATS_AERO_API_KEY=sua_chave_partner_api
SEATS_AERO_DAILY_CALLS=200

# Opcional — Executiva/Primeira em dinheiro sob demanda (escolha uma)
SERPAPI_API_KEY=sua_chave_serpapi
SERPAPI_DAILY_CALLS=8
# SEARCHAPI_API_KEY=sua_chave_searchapi
```

Observações:

- Se o seu `.env.local` ainda tiver `AWARD_PROVIDER=mock` (legado), **não precisa mudar**: com
  `SEATS_AERO_API_KEY` preenchida a Seats.aero é ativada automaticamente no modo `live`.
  Para desligar de propósito, use `AWARD_PROVIDER=disabled`.
- Não deixe espaços nem aspas extras em volta das chaves.

## 4. Reiniciar e conferir

1. Reinicie o servidor (`npm run dev`) para carregar as novas variáveis.
2. Abra `/explorar`:
   - O cabeçalho passa a mostrar **“Milhas ao vivo”** e o aviso de fontes desaparece.
   - Clique em **Executiva** na faixa de cabines. Se o cache ainda não tiver resgates, a busca chama a Seats.aero
     na hora (uma única chamada cobre várias rotas, datas e todas as cabines).
   - Defina **Origens** e **Destinos** (ex.: `GRU` → `MAD`) para buscar um par específico; com SerpApi/SearchApi
     configurada, a tarifa em dinheiro da mesma cabine aparece em **Ref. dinheiro** e o app calcula a economia.
3. Ajuste **Milheiro** (R$ por 1.000 milhas) para ver o custo equivalente em reais de cada resgate.

## 5. Como a cota é protegida

| Proteção | Valor |
|---|---|
| Teto diário Seats.aero | `SEATS_AERO_DAILY_CALLS` (padrão 200), com reserva dos últimos 10% para buscas prioritárias |
| Cooldown por busca de milhas | 15 min por combinação origem/destino/cabine/datas |
| Radar automático de milhas | 1 chamada a cada 3 h (GRU/GIG → principais destinos internacionais) |
| Teto diário Google Flights | `SERPAPI_DAILY_CALLS` (padrão 8) na SerpApi; limite fixo de 8 chamadas/dia na SearchApi |
| Cache de dinheiro premium | 6 h por rota/cabine/data, no máximo 4 consultas por busca |
| `Retry-After` / HTTP 429 | Respeitados; a fonte fica em espera e o cache válido continua sendo exibido |

Regras de conformidade (sempre ativas): zero scraping, zero login automatizado em companhias ou programas de
fidelidade, nenhuma senha/CPF coletados, `NO_RESULTS` nunca conta como falha e `PROVIDER_ERROR` nunca apaga
dados válidos já em cache.

## 6. Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Aviso “Milhas em todas as cabines · não conectada” continua | Servidor não reiniciado ou chave vazia | Reinicie e confira a variável no `.env.local` |
| “Falha na fonte de dados” após conectar | Chave inválida (`AUTH_FAILED`) ou cota esgotada (`QUOTA_EXCEEDED`) | Gere outra chave na Seats.aero ou aguarde a virada do dia (UTC) |
| Executiva sem preço em dinheiro | Sem SerpApi/SearchApi ou sem destino definido | Configure uma das chaves e escolha um destino |
| Em produção a Seats.aero não responde | Bloqueio de política sem aprovação escrita | Solicite aprovação comercial e defina `SEATS_AERO_PRODUCTION_APPROVED=true` |
