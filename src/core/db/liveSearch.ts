import { SALES_HORIZON_DAYS } from "@/core/search/query";
import type { Cabin, ExploreQuery, NormalizedAwardFare, NormalizedCashFare, NormalizedFare, ProviderFetchResult,
  ProviderQuery, ProviderStatus } from "../contracts";
import { DAY_MS, DealScoringEngine } from "../cpm/engine";
import type { ExploreAwardOptions } from "../providers/award/seatsAero";
import { historyStats } from "../scheduler/history";
import { dedupeFaresByFingerprint } from "./fingerprint";
import type { ChannelUpdate, MonitoringRepository, RouteInput, SnapshotRecord, SnapshotWrite } from "./repository";
import type { SharedSearchCache } from "./searchCache";

/** Fonte de milhas com radar multi-rota (Seats.aero Cached Search). */
export interface AwardExplorer {
  readonly id: string;
  fetchExploreAwards(options: ExploreAwardOptions): Promise<ProviderFetchResult<NormalizedAwardFare>>;
}
/** Feed de econômica em massa (Travelpayouts) por origem/destino. */
export interface EconomyExplorer {
  readonly id: string;
  fetchExploreFares(origin: string, destination?: string, limit?: number, tier?: number): Promise<ProviderFetchResult<NormalizedCashFare>>;
}
/** Tarifa em dinheiro sob demanda por rota/data/cabine (Google Flights hospedado). */
export interface CashFetcher {
  readonly id: string;
  fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedCashFare>>;
}

export interface LiveSearchOptions {
  cabin?: Cabin;
  mode?: ExploreQuery["mode"];
  departFrom?: string;
  departTo?: string;
}

export interface LiveSearchDeps {
  repo: MonitoringRepository;
  award?: AwardExplorer;
  economyCash?: EconomyExplorer;
  premiumCash?: CashFetcher;
  /** Id gravado no canal de milhas das rotas de econômica quando não há fonte de milhas (semântica legada). */
  unconfiguredAwardId?: string;
  /** Lock persistente compartilhado (`shared_refresh_locks` no Neon) para proteger cotas entre instâncias serverless. */
  lockStore?: Pick<SharedSearchCache, "tryAcquireRefreshLock">;
  now?: () => Date;
  onSnapshots?: (snapshots: SnapshotRecord[]) => Promise<void>;
}

export interface LiveSearchReport {
  awardCalls: number;
  premiumCashCalls: number;
  economyCashCalls: number;
  snapshots: number;
}

const MINUTE = 60_000;
const AWARD_COOLDOWN_MS = 15 * MINUTE;
const ECONOMY_COOLDOWN_MS = 15 * MINUTE;
const PREMIUM_CACHE_MS = 6 * 60 * MINUTE;
const AWARD_TTL_MS = 3 * 60 * MINUTE;
const CASH_TTL_MS = 6 * 60 * MINUTE;
const MAX_ORIGINS = 3;
const MAX_DESTINATIONS = 8;
const MAX_PREMIUM_CALLS = 4;
const MAX_ECONOMY_CALLS = 4;
const MAX_COOLDOWN_MS = PREMIUM_CACHE_MS;
const DEFAULT_ORIGINS = ["GRU", "GIG"];
const PREMIUM_OFFSETS_DAYS = [21, 45];

const civil = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: string, days: number) => civil(new Date(Date.parse(date + "T00:00:00Z") + days * DAY_MS));
const routeKey = (origin: string, destination: string, cabin: Cabin) => `${origin}|${destination}|${cabin}`;
const pairDateKey = (fare: NormalizedFare) => `${fare.origin}|${fare.destination}|${fare.cabin}|${fare.departDate}`;

interface PendingRoute {
  input: RouteInput;
  fares: NormalizedFare[];
  cash?: Omit<ChannelUpdate, "consecutiveFailures"> & { failed?: boolean };
  award?: Omit<ChannelUpdate, "consecutiveFailures"> & { failed?: boolean };
}

const statusRank: Record<ProviderStatus, number> = { NO_RESULTS: 0, PROVIDER_ERROR: 1, OK: 2 };

/**
 * Busca ao vivo sob demanda (Cache-First): milhas via Seats.aero para todas as cabines, dinheiro premium via
 * Google Flights hospedado só para Executiva/Premium/Primeira com destino concreto, e econômica em massa via
 * Travelpayouts. Cada chave tem cooldown/cache próprio; `NO_RESULTS` nunca conta como falha e
 * `PROVIDER_ERROR` nunca apaga snapshots válidos. Nenhuma tarifa é inventada.
 */
export class LiveSearchCoordinator {
  private readonly lastRun = new Map<string, number>();
  private readonly now: () => Date;

  constructor(private readonly deps: LiveSearchDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  get hasLiveSources(): boolean {
    return Boolean(this.deps.award || this.deps.economyCash || this.deps.premiumCash);
  }

  /** Marca a chave como em uso (persistindo no `lockStore` compartilhado quando disponível); retorna `false` em cooldown. */
  private async take(key: string, windowMs: number, at: number): Promise<boolean> {
    if (this.deps.lockStore) {
      return this.deps.lockStore.tryAcquireRefreshLock(
        `live:${key}`,
        Math.max(5, Math.ceil(windowMs / 1000)),
        new Date(at),
      );
    }
    for (const [entryKey, ts] of this.lastRun) {
      if (at - ts >= MAX_COOLDOWN_MS) this.lastRun.delete(entryKey);
    }
    const last = this.lastRun.get(key);
    if (last !== undefined && at - last < windowMs) return false;
    this.lastRun.set(key, at);
    return true;
  }

  private premiumDates(today: string, options: LiveSearchOptions): string[] {
    const horizon = addDays(today, SALES_HORIZON_DAYS);
    if (options.departFrom) {
      const start = options.departFrom < today ? today : options.departFrom;
      const end = options.departTo ?? addDays(start, 30);
      return [start, addDays(start, 14)].filter((date, index, all) => date <= end && date <= horizon && all.indexOf(date) === index);
    }
    return PREMIUM_OFFSETS_DAYS.map(days => addDays(today, days)).filter(date => !options.departTo || date <= options.departTo);
  }

  async search(origins?: string[], destinations?: string[], options: LiveSearchOptions = {}): Promise<LiveSearchReport> {
    const report: LiveSearchReport = { awardCalls: 0, premiumCashCalls: 0, economyCashCalls: 0, snapshots: 0 };
    if (!this.hasLiveSources) return report;
    const startedAt = this.now();
    const at = startedAt.getTime();
    const today = civil(startedAt);
    const mode = options.mode ?? "both";
    const { cabin } = options;
    const originList = [...new Set(origins?.length ? origins : DEFAULT_ORIGINS)].slice(0, MAX_ORIGINS).sort();
    const destinationList = destinations?.length ? [...new Set(destinations)].slice(0, MAX_DESTINATIONS).sort() : undefined;

    // Pré-trava rotas concretas ANTES das chamadas HTTP para evitar gasto duplicado de cota entre instâncias.
    const concreteInputs = new Map<string, RouteInput>();
    if (destinationList) {
      for (const origin of originList) for (const destination of destinationList) {
        if (origin === destination) continue;
        if (this.deps.award && mode !== "cash" && cabin) {
          concreteInputs.set(routeKey(origin, destination, cabin), { origin, destination, cabin, region: "Explorar" });
        }
        if (this.deps.premiumCash && mode !== "award" && cabin && cabin !== "economy") {
          concreteInputs.set(routeKey(origin, destination, cabin), { origin, destination, cabin, region: "Explorar" });
        }
        if (this.deps.economyCash && mode !== "award" && (!cabin || cabin === "economy")) {
          concreteInputs.set(routeKey(origin, destination, "economy"), { origin, destination, cabin: "economy", region: "Explorar" });
        }
      }
    }
    const preclaimed = new Map<string, Awaited<ReturnType<MonitoringRepository["claimRoutes"]>>[number]>();
    if (concreteInputs.size) {
      const states = await this.deps.repo.ensureRoutes([...concreteInputs.values()], startedAt);
      const claims = await this.deps.repo.claimRoutes(states.map(state => state.id), "live-search", startedAt);
      for (const claim of claims) preclaimed.set(routeKey(claim.origin, claim.destination, claim.cabin), claim);
    }
    const canQueryConcrete = (origin: string, destination: string, routeCabin: Cabin) =>
      !concreteInputs.has(routeKey(origin, destination, routeCabin)) || preclaimed.has(routeKey(origin, destination, routeCabin));

    const concreteAwardTargets = cabin && destinationList
      ? originList.flatMap(origin => destinationList.filter(dest => dest !== origin).map(dest => routeKey(origin, dest, cabin)))
      : [];
    const awardLockedOut = concreteAwardTargets.length > 0 && concreteAwardTargets.every(key => !preclaimed.has(key));
    const awardAllowed =
      this.deps.award && mode !== "cash" && !awardLockedOut
        ? await this.take(
            ["award", originList.join(","), destinationList?.join(",") ?? "*", cabin ?? "*",
              options.departFrom ?? "", options.departTo ?? ""].join("|"),
            AWARD_COOLDOWN_MS,
            at,
          )
        : false;
    const awardJob = awardAllowed && this.deps.award
      ? this.deps.award.fetchExploreAwards({ origin: originList.join(","), destination: destinationList, cabin,
        departFrom: options.departFrom && options.departFrom >= today ? options.departFrom : undefined,
        departTo: options.departTo, limit: 250, tier: 1 })
      : undefined;
    if (awardJob) report.awardCalls++;

    const premiumJobs: { origin: string; destination: string; cabin: Cabin; result: Promise<ProviderFetchResult<NormalizedCashFare>> }[] = [];
    if (this.deps.premiumCash && mode !== "award" && cabin && cabin !== "economy" && destinationList) {
      const dates = this.premiumDates(today, options);
      for (const origin of originList) for (const destination of destinationList) for (const departDate of dates) {
        if (origin === destination || premiumJobs.length >= MAX_PREMIUM_CALLS) continue;
        if (!canQueryConcrete(origin, destination, cabin)) continue;
        if (!(await this.take(["premium", origin, destination, cabin, departDate].join("|"), PREMIUM_CACHE_MS, at))) continue;
        premiumJobs.push({ origin, destination, cabin,
          result: this.deps.premiumCash.fetchFares({ origin, destination, departDate, cabin, tier: 1 }) });
      }
    }
    report.premiumCashCalls = premiumJobs.length;

    const economyJobs: { origin: string; destination?: string; result: Promise<ProviderFetchResult<NormalizedCashFare>> }[] = [];
    if (this.deps.economyCash && mode !== "award" && (!cabin || cabin === "economy")) {
      for (const origin of originList) for (const destination of destinationList ?? [undefined]) {
        if (origin === destination || economyJobs.length >= MAX_ECONOMY_CALLS) continue;
        if (destination && !canQueryConcrete(origin, destination, "economy")) continue;
        if (!(await this.take(["economy", origin, destination ?? "*"].join("|"), ECONOMY_COOLDOWN_MS, at))) continue;
        economyJobs.push({ origin, destination, result: this.deps.economyCash.fetchExploreFares(origin, destination, 25, 2) });
      }
    }
    report.economyCashCalls = economyJobs.length;
    if (!awardJob && !premiumJobs.length && !economyJobs.length) {
      for (const claim of preclaimed.values()) {
        await this.deps.repo.finish(claim, { snapshots: [], invalidate: [], updates: {} }, startedAt);
      }
      return report;
    }

    const settle = async <T>(job: Promise<T>) => job.catch(() => undefined);
    const [awardResult, premiumResults, economyResults] = await Promise.all([
      awardJob ? settle(awardJob) : Promise.resolve(undefined),
      Promise.all(premiumJobs.map(job => settle(job.result))),
      Promise.all(economyJobs.map(job => settle(job.result))),
    ]);

    const now = this.now();
    const fetchedAt = now.toISOString();
    const pending = new Map<string, PendingRoute>();
    const routeFor = (origin: string, destination: string, routeCabin: Cabin) => {
      const key = routeKey(origin, destination, routeCabin);
      let entry = pending.get(key);
      if (!entry) {
        entry = { input: { origin, destination, cabin: routeCabin, region: "Explorar" }, fares: [] };
        pending.set(key, entry);
      }
      return entry;
    };
    const merge = (current: PendingRoute["cash"], status: ProviderStatus, providerId: string, ttlMs: number, errorCode?: string) =>
      current && statusRank[current.status] >= statusRank[status] ? current : {
        providerId, status, fetchedAt, nextDate: null, errorCode,
        nextRefreshAt: new Date(now.getTime() + (status === "PROVIDER_ERROR" ? 15 * MINUTE : ttlMs)).toISOString(),
        failed: status === "PROVIDER_ERROR",
      };

    // Econômica (Travelpayouts): grava OK nos pares retornados e preserva erros/vazios explícitos sem apagar cache.
    for (let index = 0; index < economyJobs.length; index++) {
      const job = economyJobs[index];
      const result = economyResults[index];
      if (!result || (result.status === "PROVIDER_ERROR" && result.errorCode === "NOT_CONFIGURED")) continue;
      if (result.status === "OK") {
        const seen = new Set<string>();
        for (const fare of result.fares) {
          const entry = routeFor(fare.origin, fare.destination, fare.cabin);
          seen.add(routeKey(fare.origin, fare.destination, fare.cabin));
          entry.fares.push(fare);
          entry.cash = merge(entry.cash, "OK", fare.providerId, ECONOMY_COOLDOWN_MS);
          if (!this.deps.award && this.deps.unconfiguredAwardId) {
            entry.award ??= { providerId: this.deps.unconfiguredAwardId, status: "NO_RESULTS", fetchedAt, nextDate: null,
              nextRefreshAt: new Date(now.getTime() + ECONOMY_COOLDOWN_MS).toISOString() };
          }
        }
        if (job.destination && !seen.has(routeKey(job.origin, job.destination, "economy")) && !result.partial) {
          const entry = routeFor(job.origin, job.destination, "economy");
          entry.cash = merge(entry.cash, "NO_RESULTS", result.providerId, ECONOMY_COOLDOWN_MS);
        }
      } else if (result.status === "NO_RESULTS" && result.complete && job.destination) {
        const entry = routeFor(job.origin, job.destination, "economy");
        entry.cash = merge(entry.cash, "NO_RESULTS", result.providerId, ECONOMY_COOLDOWN_MS);
      } else if (result.status === "PROVIDER_ERROR") {
        if (job.destination) {
          const entry = routeFor(job.origin, job.destination, "economy");
          entry.cash = merge(entry.cash, "PROVIDER_ERROR", result.providerId, ECONOMY_COOLDOWN_MS, result.errorCode);
        } else {
          const existingRoutes = await this.deps.repo.routeStates({ origins: [job.origin], cabin: "economy" });
          for (const state of existingRoutes) {
            const entry = routeFor(state.origin, state.destination, "economy");
            entry.cash = merge(entry.cash, "PROVIDER_ERROR", result.providerId, ECONOMY_COOLDOWN_MS, result.errorCode);
          }
        }
      }
    }

    // Dinheiro premium (Google Flights hospedado): status por par consultado.
    premiumJobs.forEach((job, index) => {
      const result = premiumResults[index];
      if (!result || (result.status === "PROVIDER_ERROR" && result.errorCode === "NOT_CONFIGURED")) return;
      const entry = routeFor(job.origin, job.destination, job.cabin);
      if (result.status === "OK") {
        for (const fare of result.fares) routeFor(fare.origin, fare.destination, fare.cabin).fares.push(fare);
        entry.cash = merge(entry.cash, "OK", result.providerId, PREMIUM_CACHE_MS);
      } else if (result.status === "NO_RESULTS") {
        if (result.complete) entry.cash = merge(entry.cash, "NO_RESULTS", result.providerId, PREMIUM_CACHE_MS);
      } else {
        entry.cash = merge(entry.cash, "PROVIDER_ERROR", result.providerId, PREMIUM_CACHE_MS, result.errorCode);
      }
    });

    // Milhas (Seats.aero): OK somente nos pares com tarifa; NO_RESULTS em pares ausentes só com completude explícita.
    if (awardResult && !(awardResult.status === "PROVIDER_ERROR" && awardResult.errorCode === "NOT_CONFIGURED")) {
      const awardWithFares = new Set<string>();
      if (awardResult.status === "OK") {
        for (const fare of awardResult.fares) {
          const entry = routeFor(fare.origin, fare.destination, fare.cabin);
          awardWithFares.add(routeKey(fare.origin, fare.destination, fare.cabin));
          entry.fares.push(fare);
          entry.award = merge(entry.award, "OK", fare.providerId, AWARD_TTL_MS);
        }
      }
      if (cabin && destinationList) {
        const completeResponse = awardResult.status === "OK" ? !awardResult.partial
          : awardResult.status === "NO_RESULTS" ? awardResult.complete : false;
        for (const origin of originList) for (const destination of destinationList) {
          if (origin === destination) continue;
          const key = routeKey(origin, destination, cabin);
          if (awardResult.status === "PROVIDER_ERROR") {
            const entry = routeFor(origin, destination, cabin);
            entry.award = merge(entry.award, "PROVIDER_ERROR", awardResult.providerId, AWARD_COOLDOWN_MS, awardResult.errorCode);
          } else if (!awardWithFares.has(key) && completeResponse) {
            const entry = routeFor(origin, destination, cabin);
            entry.award = merge(entry.award, "NO_RESULTS", awardResult.providerId, AWARD_COOLDOWN_MS);
          }
        }
      } else if (awardResult.status === "PROVIDER_ERROR") {
        const existingRoutes = await this.deps.repo.routeStates({ origins: originList, ...(cabin ? { cabin } : {}) });
        for (const state of existingRoutes) {
          const entry = routeFor(state.origin, state.destination, state.cabin);
          entry.award = merge(entry.award, "PROVIDER_ERROR", awardResult.providerId, AWARD_COOLDOWN_MS, awardResult.errorCode);
        }
      }
    }

    const routes = [...pending.values()].filter(entry => entry.fares.length || entry.cash || entry.award);
    const neededForClaim = routes.filter(entry => !preclaimed.has(routeKey(entry.input.origin, entry.input.destination, entry.input.cabin)));
    const extraClaims = neededForClaim.length
      ? await (async () => {
          const states = await this.deps.repo.ensureRoutes(neededForClaim.map(entry => entry.input), now);
          return this.deps.repo.claimRoutes(states.map(state => state.id), "live-search", now);
        })()
      : [];
    const claims = [...preclaimed.values(), ...extraClaims];
    if (!claims.length) return report;

    const fx = await this.deps.repo.latestFx(now, false);
    const engine = new DealScoringEngine(() => now);
    const activeClaims = claims.filter(claim => pending.has(routeKey(claim.origin, claim.destination, claim.cabin)));
    const history = activeClaims.length ? await this.deps.repo.history({ routeIds: activeClaims.map(claim => claim.id),
      since: new Date(now.getTime() - 90 * DAY_MS), until: now, synthetic: false }) : [];

    for (const claim of claims) {
      const entry = pending.get(routeKey(claim.origin, claim.destination, claim.cabin));
      if (!entry) {
        // Libera lock pré-reservado cujo resultado foi parcial/sem alterações.
        await this.deps.repo.finish(claim, { snapshots: [], invalidate: [], updates: {} }, now);
        continue;
      }
      const existing = await this.deps.repo.routeSnapshots(claim.id);
      const cashByDate = new Map<string, NormalizedCashFare>();
      for (const fare of [...existing.map(row => row.fare), ...entry.fares]) {
        if (fare.kind !== "cash") continue;
        const key = pairDateKey(fare);
        const current = cashByDate.get(key);
        if (!current || fare.price.amount < current.price.amount) cashByDate.set(key, fare);
      }
      const samples = history.filter(sample => sample.routeId === claim.id);
      const durations = entry.fares.map(fare => fare.durationMin).filter((value): value is number => !!value && value > 0);
      const minRouteDurationMin = durations.length ? Math.min(...durations) : undefined;
      // Deduplica por fingerprint (menor tarifa) antes do upsert em lote: o mesmo voo pode vir repetido no feed.
      const snapshots: SnapshotWrite[] = dedupeFaresByFingerprint(entry.fares).fares.map(({ fingerprint: key, fare }) => {
        const comparison = fare.kind === "award" ? cashByDate.get(pairDateKey(fare)) : undefined;
        const stats = historyStats(samples, fare);
        return { routeId: claim.id, fingerprint: key, fare, comparison, historyStats: stats, minRouteDurationMin,
          scoring: engine.evaluate({ fare, cash: comparison, fx, history: stats, minRouteDurationMin }),
          expiresAt: new Date(now.getTime() + (fare.kind === "award" ? AWARD_TTL_MS : CASH_TTL_MS)).toISOString() };
      });
      const channel = (update: PendingRoute["cash"], failures: number): ChannelUpdate | undefined => {
        if (!update) return undefined;
        const { failed, ...rest } = update;
        const consecutiveFailures = failed ? failures + 1 : 0;
        // Backoff exponencial em PROVIDER_ERROR: ttl * min(8, 2^falhas), sem invalidar o cache existente.
        const nextRefreshAt = failed
          ? new Date(now.getTime() + 15 * MINUTE * Math.min(8, 2 ** consecutiveFailures)).toISOString() : rest.nextRefreshAt;
        return { ...rest, nextRefreshAt, consecutiveFailures };
      };
      const updates = {
        ...(entry.cash ? { cash: channel(entry.cash, claim.cashFailures) } : {}),
        ...(entry.award ? { award: channel(entry.award, claim.awardFailures) } : {}),
      };
      const saved = await this.deps.repo.finish(claim, { snapshots, invalidate: [], updates }, now);
      report.snapshots += saved?.length ?? 0;
      if (saved?.length) {
        try { await this.deps.onSnapshots?.(saved); }
        catch { console.error("Falha ao avaliar alertas da busca ao vivo."); }
      }
    }
    return report;
  }
}
