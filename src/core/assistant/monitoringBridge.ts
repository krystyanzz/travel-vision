import { airport } from "../airportsDb";
import type { CommunityReportsStore } from "../awards/community";
import { awardRegionForIata, primaryAirportForPlace, resolvePlaceAirports } from "../awards/geo";
import { canonicalProgramId } from "../awards/graph";
import { searchAwardsV2 } from "../awards/service";
import {
  AWARD_EVIDENCE_RANK,
  type AwardEvidenceLevel,
  type AwardOfferV2,
  type Cabin,
  type NormalizedCashFare,
  type ProviderCapabilities,
  type ProviderFetchResult,
} from "../contracts";
import type { MonitoringRepository } from "../db/repository";
import type { ProviderBudget } from "../providers/base";
import { TravelpayoutsCashProvider } from "../providers/cash/travelpayouts";
import { providerMode } from "../providers/registry";

// Ponte do assistente com o motor v2: (1) faixas de resgate da nossa Award API v2 (`searchAwardsV2`), com o hub
// de São Paulo quando a origem é regional, e (2) uma consulta leve e sob demanda à Travelpayouts quando o banco
// local ainda não tem preço em dinheiro da rota. Tudo é injetável: nos testes não há rede.

/** Hub internacional usado quando a origem não tem voo para fora do continente. */
export const MAIN_HUB = "GRU";
const MAIN_HUB_AIRPORTS = new Set(resolvePlaceAirports("SAO").concat(MAIN_HUB));

/** Aeroportos brasileiros com voos intercontinentais regulares (o resto conecta em um deles). */
const BR_INTERNATIONAL_GATEWAYS = new Set([
  "GRU", "SAO", "VCP", "GIG", "RIO", "BSB", "CNF", "BHZ", "SSA", "REC", "FOR", "NAT", "POA", "FLN", "BEL",
]);

const countryOf = (code: string) => airport(primaryAirportForPlace(code))?.country ?? null;

/** Rota para outro país: só aí as tabelas de resgate de parceiros fazem sentido (doméstico é tarifa dinâmica). */
export function isInternationalRoute(origin: string, destination: string): boolean {
  const a = countryOf(origin);
  const b = countryOf(destination);
  return !!a && !!b && a !== b;
}

/** Origem brasileira sem voo intercontinental indo para fora da América do Sul: o resgate sai do hub de São Paulo. */
export function needsMainHub(origin: string, destination: string): boolean {
  const o = origin.toUpperCase();
  if (BR_INTERNATIONAL_GATEWAYS.has(o) || MAIN_HUB_AIRPORTS.has(o)) return false;
  return countryOf(o) === "BR" && awardRegionForIata(destination) !== "south_america";
}

// ---------------------------------------------------------------------------------------------------------------
// Milhas: Award API v2
// ---------------------------------------------------------------------------------------------------------------

export interface AssistantAwardOption {
  program: string;
  programName: string;
  origin: string;
  destination: string;
  cabin: Cabin;
  /** Milhas de um trecho (o menor valor da faixa). */
  milesOneWay: number;
  milesRangeOneWay: { min: number; max: number } | null;
  /** Milhas da viagem inteira: um trecho (só ida) ou dois (ida e volta). */
  milesTotal: number;
  milesRangeTotal: { min: number; max: number } | null;
  legs: 1 | 2;
  tripLabel: "só ida" | "ida e volta (2 trechos)";
  taxesBrl: number | null;
  evidenceLevel: AwardEvidenceLevel;
  /** Selo honesto: tabela oficial, relato da comunidade ou resgate visto em fonte licenciada. */
  evidenceLabel: string;
  transferBanks: { bankName: string; ratioLabel: string }[];
  /** Hub de onde o resgate sai quando a origem é regional (ex.: "GRU"). */
  viaHub?: string;
  /**
   * Ida e volta montada a partir de uma observação de um trecho só (confirmed/cached): a volta não foi vista,
   * então o selo deixa de ser "Resgate disponível" e vira estimativa de 2 trechos.
   */
  returnEstimated?: boolean;
  deepLink: string;
}

export interface AssistantAwardSource {
  capabilities: ProviderCapabilities;
  repo?: Pick<MonitoringRepository, "listSnapshots">;
  communityStore?: CommunityReportsStore;
}

export const OFFLINE_AWARD_CAPABILITIES: ProviderCapabilities = {
  mode: "mock",
  awardLive: false,
  premiumCashLive: false,
  economyCashLive: false,
  activeAwardProvider: null,
  activeCashProviders: [],
};

const EVIDENCE_LABEL: Record<AwardEvidenceLevel, string> = {
  confirmed: "Resgate disponível · confirmar no site",
  cached: "Visto há pouco em fonte licenciada · confirmar no site",
  inventory_signal: "Sinal de inventário · sem assento garantido",
  community_report: "Relato da comunidade · sem assento garantido",
  chart_estimate: "Tabela oficial · sem assento garantido",
};

/** Selo de quem pediu ida e volta mas só a ida foi observada: nunca promete a volta. */
export const ROUND_TRIP_FROM_OUTBOUND_LABEL = "Estimativa ida e volta (baseada na ida) · confirmar a volta no site";

/** Níveis que dizem respeito a um voo observado de um trecho (a tabela e o relato não afirmam assento). */
const OBSERVED_ONE_LEG = new Set<AwardEvidenceLevel>(["confirmed", "cached"]);

const MAX_OPTIONS = 4;

function toOption(item: AwardOfferV2, legs: 1 | 2, viaHub?: string): AssistantAwardOption {
  const range = item.milesRange && item.milesRange.max > item.milesRange.min ? item.milesRange : null;
  const returnEstimated = legs === 2 && OBSERVED_ONE_LEG.has(item.evidence.level);
  return {
    program: item.program,
    programName: item.programName,
    origin: item.origin,
    destination: item.destination,
    cabin: item.cabin,
    milesOneWay: item.miles,
    milesRangeOneWay: range,
    milesTotal: item.miles * legs,
    milesRangeTotal: range ? { min: range.min * legs, max: range.max * legs } : null,
    legs,
    tripLabel: legs === 2 ? "ida e volta (2 trechos)" : "só ida",
    taxesBrl: item.taxesBrl,
    evidenceLevel: item.evidence.level,
    evidenceLabel: returnEstimated ? ROUND_TRIP_FROM_OUTBOUND_LABEL : EVIDENCE_LABEL[item.evidence.level],
    ...(returnEstimated ? { returnEstimated: true } : {}),
    transferBanks: item.transferPaths.slice(0, 3).map((t) => ({ bankName: t.bankName, ratioLabel: t.ratioLabel })),
    ...(viaHub ? { viaHub } : {}),
    deepLink: item.deepLink,
  };
}

/** Melhor oferta por programa: evidência mais forte primeiro, depois menos milhas. */
function bestPerProgram(entries: { item: AwardOfferV2; viaHub?: string }[]) {
  const best = new Map<string, { item: AwardOfferV2; viaHub?: string }>();
  for (const e of entries) {
    const prev = best.get(e.item.program);
    const rank = AWARD_EVIDENCE_RANK[e.item.evidence.level];
    const prevRank = prev ? AWARD_EVIDENCE_RANK[prev.item.evidence.level] : -1;
    if (!prev || rank > prevRank || (rank === prevRank && e.item.miles < prev.item.miles)) best.set(e.item.program, e);
  }
  return [...best.values()];
}

export interface AwardOptionsResult {
  options: AssistantAwardOption[];
  cabin: Cabin;
  /** Hub usado para parte (ou todas) das opções; null quando tudo sai da própria origem. */
  viaHub: string | null;
}

/**
 * Até 4 programas da Award API v2 para a rota, ordenados por menos milhas, com o total da viagem (×2 na ida e volta).
 * Origem regional para fora do continente: as faixas saem do hub de São Paulo (GRU), sinalizadas em `viaHub`;
 * observações reais saindo da própria origem continuam valendo.
 */
export async function findAwardOptions(
  input: {
    origin: string;
    destination: string;
    cabin: Cabin | null;
    departDate?: string | null;
    /** Janela de ida pedida (mês, período): observações com data fora dela não valem para a resposta. */
    window?: { from: string; to: string } | null;
    roundTrip: boolean;
    program?: string | null;
  },
  source: AssistantAwardSource,
  now: Date,
): Promise<AwardOptionsResult> {
  const cabin = input.cabin ?? "economy";
  const legs: 1 | 2 = input.roundTrip ? 2 : 1;
  const empty: AwardOptionsResult = { options: [], cabin, viaHub: null };
  const origin = input.origin.toUpperCase();
  const destination = input.destination.toUpperCase();
  if (primaryAirportForPlace(origin) === primaryAirportForPlace(destination) || !isInternationalRoute(origin, destination)) return empty;

  // só a tabela não tem data; o que foi observado precisa cair no dia (ou na janela) que o cliente pediu
  const win = input.departDate ? { from: input.departDate, to: input.departDate } : (input.window ?? null);
  const inWindow = (i: AwardOfferV2) => !win || i.evidence.level === "chart_estimate" || !i.departDate || (i.departDate >= win.from && i.departDate <= win.to);
  const search = async (from: string) => {
    try {
      const res = await searchAwardsV2(
        { origin: from, destination, cabin, includeEstimates: true, ...(input.departDate ? { departDate: input.departDate } : {}) },
        { repo: source.repo, communityStore: source.communityStore, capabilities: source.capabilities, now },
      );
      return res.items.filter(inWindow);
    } catch {
      return [];
    }
  };

  const hubFirst = needsMainHub(origin, destination);
  const own = await search(origin);
  let entries: { item: AwardOfferV2; viaHub?: string }[];
  if (hubFirst) {
    // da própria origem só vale o que foi observado de verdade; a tabela por distância sai do hub
    const observed = own.filter((i) => i.evidence.level !== "chart_estimate").map((item) => ({ item }));
    const hub = (await search(MAIN_HUB)).map((item) => ({ item, viaHub: MAIN_HUB }));
    entries = [...observed, ...hub];
  } else if (!own.length && !MAIN_HUB_AIRPORTS.has(origin)) {
    entries = (await search(MAIN_HUB)).map((item) => ({ item, viaHub: MAIN_HUB }));
  } else {
    entries = own.map((item) => ({ item }));
  }

  const cited = input.program ? canonicalProgramId(input.program) : null;
  const options = bestPerProgram(entries)
    .sort((a, b) => a.item.miles - b.item.miles || a.item.program.localeCompare(b.item.program))
    .map((e) => toOption(e.item, legs, e.viaHub));
  // o programa citado pelo cliente nunca some da lista
  const citedIdx = cited ? options.findIndex((o) => o.program === cited) : -1;
  const picked = citedIdx >= MAX_OPTIONS ? [...options.slice(0, MAX_OPTIONS - 1), options[citedIdx]] : options.slice(0, MAX_OPTIONS);
  return { options: picked, cabin, viaHub: picked.some((o) => o.viaHub) ? MAIN_HUB : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Dinheiro: consulta leve sob demanda (Travelpayouts)
// ---------------------------------------------------------------------------------------------------------------

/** O pedaço do provedor que a consulta usa (o TravelpayoutsCashProvider atende; nos testes, um dublê). */
export interface MonthFareFetcher {
  readonly id: string;
  fetchMonthFares(origin: string, destination: string, month: string, tier?: number): Promise<ProviderFetchResult<NormalizedCashFare>>;
}

export interface OnDemandCashQuery {
  origin: string;
  destination: string;
  /** Dias de ida aceitos. */
  outFrom: string;
  outTo: string;
  /** Ida e volta: dias de volta aceitos e quantos dias de viagem (volta − ida). */
  back?: { from: string; to: string; minDays: number; maxDays: number } | null;
  today: string;
  /** Só voo direto (como pedido na conversa). */
  directOnly?: boolean;
}

export interface CashReference {
  origin: string;
  destination: string;
  /** Saiu do hub porque a própria origem não tinha tarifa. */
  viaHub: string | null;
  roundTrip: boolean;
  /** Ida e volta foi pedida, mas nenhuma volta fechou a duração: o valor é só do trecho de ida. */
  returnMissing?: boolean;
  totalBrl: number;
  outDate: string;
  backDate: string | null;
  carrier: string | null;
  providerId: string;
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
const monthsBetween = (from: string, to: string, cap: number) => {
  const out: string[] = [];
  let m = from.slice(0, 7);
  while (m <= to.slice(0, 7) && out.length < cap) {
    out.push(m);
    const [y, mo] = m.split("-").map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }
  return out;
};

/** Resultado por rota/mês guardado por 10 min: a resposta refeita depois da coleta não gasta cota de novo. */
const MONTH_CACHE_TTL_MS = 10 * 60_000;
/** Teto de entradas: o processo vive muito e cada rota/mês nova seria guardada para sempre. */
export const MONTH_CACHE_MAX_ENTRIES = 200;
const monthCache = new Map<string, { at: number; fares: NormalizedCashFare[] }>();

/** Tira o que venceu e, passando do teto, as entradas mais antigas (o Map guarda a ordem de inserção). */
function pruneMonthCache(nowMs: number) {
  for (const [key, entry] of monthCache) if (nowMs - entry.at >= MONTH_CACHE_TTL_MS) monthCache.delete(key);
  while (monthCache.size > MONTH_CACHE_MAX_ENTRIES) {
    const oldest = monthCache.keys().next().value;
    if (oldest === undefined) break;
    monthCache.delete(oldest);
  }
}

/** Tamanho atual do cache em memória (testes). */
export function onDemandCashCacheSize() {
  return monthCache.size;
}

/** Resposta de um mês: `failed` quando o provedor errou ou não respondeu a tempo (nunca é "sem voos"). */
interface MonthFaresResult {
  fares: NormalizedCashFare[];
  failed: boolean;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function monthFares(fetcher: MonthFareFetcher, origin: string, destination: string, month: string, timeoutMs: number, nowMs: number): Promise<MonthFaresResult> {
  const key = `${fetcher.id}|${origin}|${destination}|${month}`;
  const hit = monthCache.get(key);
  if (hit && nowMs - hit.at < MONTH_CACHE_TTL_MS) return { fares: hit.fares, failed: false };
  if (hit) monthCache.delete(key);
  // tier 1: abaixo dos alertas (tier 0), acima do sweep; o orçamento do provedor decide se ainda há cota
  const res = await withTimeout(fetcher.fetchMonthFares(origin, destination, month, 1).catch(() => null), timeoutMs);
  // timeout/exceção e PROVIDER_ERROR: falha, não "sem voos"; não apaga nem guarda nada
  if (!res || res.status === "PROVIDER_ERROR") return { fares: [], failed: true };
  // NO_RESULTS é resposta válida (guarda)
  const fares = res.status === "OK" ? res.fares : [];
  monthCache.set(key, { at: nowMs, fares });
  pruneMonthCache(nowMs);
  return { fares, failed: false };
}

/** Limpa o cache em memória (testes). */
export function clearOnDemandCashCache() {
  monthCache.clear();
}

/** Referência achada (ou null) e se a ida falhou por erro/timeout do provedor (aí não se tenta outra origem). */
interface ReferenceAttempt {
  ref: CashReference | null;
  failed: boolean;
}

async function referenceFrom(fetcher: MonthFareFetcher, origin: string, q: OnDemandCashQuery, timeoutMs: number, nowMs: number): Promise<ReferenceAttempt> {
  const outFrom = q.outFrom < q.today ? q.today : q.outFrom;
  if (outFrom > q.outTo) return { ref: null, failed: false };
  const outMonths = monthsBetween(outFrom, q.outTo, 2);
  const backMonths = q.back ? monthsBetween(q.back.from < outFrom ? outFrom : q.back.from, q.back.to, 2) : [];
  const outLists = await Promise.all(outMonths.map((m) => monthFares(fetcher, origin, q.destination, m, timeoutMs, nowMs)));
  const usable = (f: NormalizedCashFare) =>
    f.cabin === "economy" && !f.isSynthetic && f.price.currency === "BRL" && f.price.amount > 0 && (!q.directOnly || f.stops === 0);
  const outs = outLists.flatMap((l) => l.fares).filter((f) => usable(f) && f.departDate >= outFrom && f.departDate <= q.outTo);
  if (!outs.length) return { ref: null, failed: outLists.some((l) => l.failed) };
  // a volta só é consultada quando há ida: sem ida, nenhuma chamada a mais da cota
  const backLists = await Promise.all(backMonths.map((m) => monthFares(fetcher, q.destination, origin, m, timeoutMs, nowMs)));
  const carrier = (f: NormalizedCashFare) => f.operatingCarriers[0] ?? null;

  if (q.back) {
    const backs = backLists.flatMap((l) => l.fares).filter((f) => usable(f) && f.departDate >= q.back!.from && f.departDate <= q.back!.to);
    let best: { out: NormalizedCashFare; back: NormalizedCashFare; total: number } | null = null;
    for (const o of outs) {
      for (const b of backs) {
        const days = daysBetween(o.departDate, b.departDate);
        if (days < q.back.minDays || days > q.back.maxDays) continue;
        const total = o.price.amount + b.price.amount;
        if (!best || total < best.total) best = { out: o, back: b, total };
      }
    }
    if (best) {
      const sameCarrier = carrier(best.out) && carrier(best.out) === carrier(best.back) ? carrier(best.out) : null;
      const ref: CashReference = { origin, destination: q.destination, viaHub: null, roundTrip: true, totalBrl: Math.round(best.total), outDate: best.out.departDate,
        backDate: best.back.departDate, carrier: sameCarrier, providerId: fetcher.id };
      return { ref, failed: false };
    }
  }
  const cheapest = outs.reduce((a, b) => (b.price.amount < a.price.amount || (b.price.amount === a.price.amount && b.departDate < a.departDate) ? b : a));
  const ref: CashReference = { origin, destination: q.destination, viaHub: null, roundTrip: false, totalBrl: Math.round(cheapest.price.amount),
    outDate: cheapest.departDate, backDate: null, carrier: carrier(cheapest), providerId: fetcher.id, ...(q.back ? { returnMissing: true } : {}) };
  return { ref, failed: false };
}

/**
 * Preço real sob demanda quando o banco local não tem a rota: primeiro da própria origem; sem tarifa (ou origem
 * regional sem voo para fora), do hub de São Paulo (GRU), sinalizado em `viaHub`. Sem fetcher, não consulta nada.
 */
export async function onDemandCashReference(
  q: OnDemandCashQuery,
  fetcher: MonthFareFetcher | null | undefined,
  opts: { timeoutMs?: number; now?: Date } = {},
): Promise<CashReference | null> {
  if (!fetcher) return null;
  const timeoutMs = opts.timeoutMs ?? 4_000;
  const nowMs = (opts.now ?? new Date()).getTime();
  const origin = primaryAirportForPlace(q.origin);
  const destination = primaryAirportForPlace(q.destination);
  const query = { ...q, destination };
  const own = await referenceFrom(fetcher, origin, query, timeoutMs, nowMs);
  if (own.ref) return own.ref;
  // só cai para o hub quando a própria origem respondeu de verdade sem tarifa (NO_RESULTS); erro ou timeout não
  // vira "sem voos" nem gasta mais uma chamada da cota em cima da falha
  if (own.failed || MAIN_HUB_AIRPORTS.has(origin)) return null;
  const hub = await referenceFrom(fetcher, MAIN_HUB, query, timeoutMs, nowMs);
  return hub.ref ? { ...hub.ref, viaHub: MAIN_HUB } : null;
}

/**
 * Coleta legada sob demanda (robôs v1: calendário/Travelpayouts, Google) só em `PROVIDER_MODE=live`. Em `mock`
 * (ou modo inválido) a resposta não pede atualização em segundo plano: zero rede, mesmo com token preenchido.
 */
export function legacyCollectAllowed(env: Record<string, string | undefined> = process.env): boolean {
  try {
    return providerMode(env) === "live";
  } catch {
    return false;
  }
}

let defaultFetcher: { key: string; fetcher: TravelpayoutsCashProvider } | null = null;

/**
 * Travelpayouts sob demanda só em `PROVIDER_MODE=live` com `TRAVELPAYOUTS_TOKEN`; senão null (sem rede).
 * Uma instância por processo, com o orçamento compartilhado do repositório quando houver (cota diária e por minuto).
 */
export function defaultCashOnDemand(env: Record<string, string | undefined> = process.env, budget?: ProviderBudget): MonthFareFetcher | null {
  let mode: "mock" | "live";
  try {
    mode = providerMode(env);
  } catch {
    return null;
  }
  const token = env.TRAVELPAYOUTS_TOKEN?.trim();
  if (mode !== "live" || !token) return null;
  const key = `${budget ? "shared" : "local"}`;
  if (defaultFetcher?.key === key) return defaultFetcher.fetcher;
  const daily = Number(env.TRAVELPAYOUTS_DAILY_CALLS);
  const fetcher = new TravelpayoutsCashProvider({
    apiKey: token,
    marker: env.TRAVELPAYOUTS_MARKER,
    subId: env.TRAVELPAYOUTS_SUB_ID,
    budget,
    timeoutMs: 4_000,
    dailyLimit: Number.isSafeInteger(daily) && daily > 0 ? daily : 1000,
  });
  defaultFetcher = { key, fetcher };
  return fetcher;
}
