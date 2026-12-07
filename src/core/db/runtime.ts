import type { NormalizedCashFare, ProviderCapabilities } from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import { fetchPtax } from "../providers/fx/bcbPtax";
import { SeatsAeroProvider } from "../providers/award/seatsAero";
import { GoogleFlightsProvider } from "../providers/cash/googleFlights";
import { TravelpayoutsCashProvider } from "../providers/cash/travelpayouts";
import { mockFx, mocksAllowed, MOCK_CABINS, MOCK_ROUTES } from "../providers/mock/mockFlightProvider";
import { createProviders, describeProviderCapabilities, isUsableAwardProvider, providerMode, type ProviderSet } from "../providers/registry";
import { MonitoringWorker } from "../scheduler/worker";
import { historyStats } from "../scheduler/history";
import { LiveSearchCoordinator, type AwardExplorer, type LiveSearchOptions } from "./liveSearch";
import { offerFingerprint } from "./fingerprint";
import { MemoryMonitoringRepository } from "./memoryRepo";
import { createPostgresRepository } from "./postgresRepo";
import type { HistorySample, MonitoringRepository, RouteInput, SnapshotRecord, SnapshotWrite } from "./repository";
import { getSharedSearchCache, type SharedSearchCache } from "./searchCache";

export class MonitoringUnavailable extends Error {}

export function demoRoutes(): RouteInput[] {
  return MOCK_ROUTES.flatMap(([origin, destination, region]) => MOCK_CABINS.map(cabin => ({ origin, destination, region, cabin })));
}

export const LIVE_CASH_ROUTES: RouteInput[] = [
  // Europa (8)
  { origin: "GRU", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "GIG", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "MAD", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "CDG", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "FCO", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "LHR", region: "Europa", cabin: "economy" },
  { origin: "REC", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "CNF", destination: "LIS", region: "Europa", cabin: "economy" },
  // EUA (5)
  { origin: "GRU", destination: "MIA", region: "EUA", cabin: "economy" },
  { origin: "GIG", destination: "MIA", region: "EUA", cabin: "economy" },
  { origin: "GRU", destination: "MCO", region: "EUA", cabin: "economy" },
  { origin: "GRU", destination: "JFK", region: "EUA", cabin: "economy" },
  { origin: "BSB", destination: "MIA", region: "EUA", cabin: "economy" },
  // América do Sul (5)
  { origin: "GRU", destination: "SCL", region: "América do Sul", cabin: "economy" },
  { origin: "GIG", destination: "SCL", region: "América do Sul", cabin: "economy" },
  { origin: "GRU", destination: "EZE", region: "América do Sul", cabin: "economy" },
  { origin: "GIG", destination: "EZE", region: "América do Sul", cabin: "economy" },
  { origin: "GRU", destination: "MVD", region: "América do Sul", cabin: "economy" },
  // Brasil (12)
  { origin: "GRU", destination: "REC", region: "Brasil", cabin: "economy" },
  { origin: "GRU", destination: "SSA", region: "Brasil", cabin: "economy" },
  { origin: "GRU", destination: "FOR", region: "Brasil", cabin: "economy" },
  { origin: "GRU", destination: "FLN", region: "Brasil", cabin: "economy" },
  { origin: "GRU", destination: "POA", region: "Brasil", cabin: "economy" },
  { origin: "GRU", destination: "CNF", region: "Brasil", cabin: "economy" },
  { origin: "GRU", destination: "BSB", region: "Brasil", cabin: "economy" },
  { origin: "GIG", destination: "REC", region: "Brasil", cabin: "economy" },
  { origin: "GIG", destination: "SSA", region: "Brasil", cabin: "economy" },
  { origin: "BSB", destination: "REC", region: "Brasil", cabin: "economy" },
  { origin: "CNF", destination: "REC", region: "Brasil", cabin: "economy" },
  { origin: "REC", destination: "GRU", region: "Brasil", cabin: "economy" },
];

export async function storeMockFx(repository: MonitoringRepository, now: Date) {
  const midnight = new Date(now.toISOString().slice(0, 10));
  await repository.storeFx(Object.entries(mockFx(midnight)).map(([currency, quote]) => ({
    currency, buy: quote.sell, sell: quote.sell, quotedAt: quote.quotedAt, isSynthetic: true, bulletin: "Fechamento",
  })));
}

function nextMonths(now: Date, count: number): string[] {
  const months: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
}

const cashFingerprint = offerFingerprint;

async function syncTravelpayoutsLiveCache(
  repo: MonitoringRepository,
  cashProvider: TravelpayoutsCashProvider,
  /** Id do canal de milhas "sem fonte" (semântica legada) ou `null` quando a Seats.aero está ativa. */
  unconfiguredAwardId: string | null,
  now: Date,
  onSnapshots?: (snapshots: SnapshotRecord[]) => Promise<void>,
) {
  const ptax = await fetchPtax(now).catch(() => []);
  if (ptax.length) await repo.storeFx(ptax);
  const fx = await repo.latestFx(now, false);
  const months = nextMonths(now, 2);
  // Trava somente as rotas de econômica do feed em massa que estão vencidas (nunca rotas premium/milhas).
  const routes = await repo.ensureRoutes(LIVE_CASH_ROUTES, now);
  const due = routes.filter(route => route.nextCashRefreshAt <= now.toISOString());
  const claims = await repo.claimRoutes(due.map(route => route.id), "local-live-travelpayouts", now);
  if (!claims.length) return;

  const engine = new DealScoringEngine(() => now);
  const nextRefreshAt = new Date(now.getTime() + 15 * 60_000).toISOString();
  const expiresAt = new Date(now.getTime() + 6 * 3600_000).toISOString();

  await Promise.allSettled(
    claims.map(async claim => {
      const results = await Promise.all(
        months.map(month => cashProvider.fetchMonthFares(claim.origin, claim.destination, month, 2)),
      );
      const allFares: NormalizedCashFare[] = [];
      let status: "OK" | "NO_RESULTS" | "PROVIDER_ERROR" = "NO_RESULTS";
      let errorCode: string | undefined;
      for (const result of results) {
        if (result.status === "OK") {
          allFares.push(...result.fares);
          status = "OK";
        } else if (result.status === "PROVIDER_ERROR" && status !== "OK") {
          status = "PROVIDER_ERROR";
          errorCode = result.errorCode;
        }
      }

      const durations = allFares.map(f => f.durationMin).filter((d): d is number => typeof d === "number" && d > 0);
      const minRouteDurationMin = durations.length ? Math.min(...durations) : undefined;
      const samples: HistorySample[] = allFares.map(fare => ({
        routeId: claim.id,
        kind: "cash",
        departDate: fare.departDate,
        isSynthetic: false,
        observedAt: fare.observedAt,
        cashBrl: fare.price.amount,
        miles: null,
        taxesBrl: null,
        dealScore: null,
      }));
      const stats = samples.length >= 3 && allFares[0] ? historyStats(samples, allFares[0]) : undefined;

      const snapshots: SnapshotWrite[] = allFares.map(fare => ({
        routeId: claim.id,
        fingerprint: cashFingerprint(fare),
        fare,
        scoring: engine.evaluate({ fare, fx, history: stats, minRouteDurationMin }),
        historyStats: stats,
        minRouteDurationMin,
        expiresAt,
      }));

      const saved = await repo.finish(
        claim,
        {
          snapshots,
          invalidate: [],
          history: samples,
          updates: {
            cash: {
              providerId: cashProvider.id,
              status,
              fetchedAt: now.toISOString(),
              nextRefreshAt,
              nextDate: null,
              consecutiveFailures: status === "PROVIDER_ERROR" ? claim.cashFailures + 1 : 0,
              errorCode,
            },
            // Sem fonte de milhas: mantém a semântica legada "award_unconfigured" (nunca inventa disponibilidade).
            ...(unconfiguredAwardId ? { award: {
              providerId: unconfiguredAwardId,
              status: "NO_RESULTS" as const,
              fetchedAt: now.toISOString(),
              nextRefreshAt,
              nextDate: null,
              consecutiveFailures: 0,
            } } : {}),
          },
        },
        now,
      );
      if (saved && saved.length) await onSnapshots?.(saved);
    }),
  );
}

export type EnsureLiveSearch = (origins?: string[], destinations?: string[], options?: LiveSearchOptions) => Promise<void>;

interface MonitoringRuntime {
  /** Versão do contrato do runtime: instâncias antigas (HMR em dev) são recriadas quando muda. */
  version: number;
  repo: MonitoringRepository;
  synthetic: boolean;
  ready: Promise<void>;
  wake: () => void;
  ensureLiveSearch: EnsureLiveSearch;
  /** Metadados públicos das fontes ativas (sem chaves, URLs ou segredos). */
  capabilities: ProviderCapabilities;
  subscribeSnapshots: (callback: (snapshots: SnapshotRecord[]) => Promise<void>) => void;
  dispose?: () => void;
}

const RUNTIME_VERSION = 2;
const AWARD_RADAR_INTERVAL_MS = 3 * 3600_000;
const AWARD_RADAR_ORIGINS = ["GRU", "GIG"];
const runtimeGlobal = globalThis as typeof globalThis & { travelVisionMonitoring?: MonitoringRuntime };

/** Liga o coordenador híbrido às fontes reais configuradas (sem fonte configurada = coordenador inerte). */
function liveCoordinator(
  repo: MonitoringRepository,
  providers: ProviderSet,
  onSnapshots?: (snapshots: SnapshotRecord[]) => Promise<void>,
  lockStore?: Pick<SharedSearchCache, "tryAcquireRefreshLock">,
) {
  const awardCandidate = providers.award as Partial<AwardExplorer>;
  const award =
    isUsableAwardProvider(providers.award) && typeof awardCandidate.fetchExploreAwards === "function"
      ? (providers.award as unknown as AwardExplorer)
      : undefined;
  const economyCash = providers.cash instanceof TravelpayoutsCashProvider && providers.cash.isConfigured ? providers.cash : undefined;
  const premium = providers.premiumCash ?? (providers.cash instanceof GoogleFlightsProvider ? providers.cash : undefined);
  return new LiveSearchCoordinator({ repo, award, economyCash, premiumCash: premium?.isConfigured ? premium : undefined,
    unconfiguredAwardId: award ? undefined : providers.award.id, lockStore, onSnapshots });
}

export async function monitoringRuntime(): Promise<MonitoringRuntime> {
  const existing = runtimeGlobal.travelVisionMonitoring;
  if (existing && existing.version === RUNTIME_VERSION) {
    await existing.ready;
    return existing;
  }
  existing?.dispose?.();
  const env = process.env;
  const mode = providerMode(env);
  const synthetic = mode === "mock";
  if (synthetic && !mocksAllowed(env)) throw new MonitoringUnavailable("Dados de demonstração desabilitados neste ambiente.");
  if (
    !env.DATABASE_URL &&
    !synthetic &&
    env.NODE_ENV === "production" &&
    env.ALLOW_EPHEMERAL_MEMORY_REPO !== "true"
  ) {
    throw new MonitoringUnavailable("Banco de dados de monitoramento não configurado.");
  }
  let subscriber: Parameters<MonitoringRuntime["subscribeSnapshots"]>[0] | undefined;
  const notify = async (snapshots: SnapshotRecord[]) => {
    try { await subscriber?.(snapshots); }
    catch { console.error("Falha ao avaliar alertas do cache local."); }
  };
  const subscribeSnapshots: MonitoringRuntime["subscribeSnapshots"] = callback => { subscriber = callback; };

  if (env.DATABASE_URL) {
    const repo = createPostgresRepository(env);
    const providers = createProviders(env, repo.budget);
    const capabilities = describeProviderCapabilities(providers, mode);
    // Com PostgreSQL, o worker central avalia snapshots recentes (sem depender de assinante em memória) e
    // shared_refresh_locks persiste cooldowns de provedores (ex.: SerpAPI 6h) entre instâncias serverless.
    const coordinator = synthetic ? undefined : liveCoordinator(repo, providers, undefined, getSharedSearchCache(env));
    const ready = repo.verifyWorkerRole().catch(async error => {
      delete runtimeGlobal.travelVisionMonitoring;
      await repo.close();
      throw error;
    });
    const instance: MonitoringRuntime = { version: RUNTIME_VERSION, repo, synthetic, ready, capabilities, subscribeSnapshots,
      wake: () => {}, ensureLiveSearch: async (origins, destinations, options) => {
        try { await coordinator?.search(origins, destinations, options); }
        catch { console.error("Falha na busca ao vivo sob demanda."); }
      } };
    runtimeGlobal.travelVisionMonitoring = instance;
    await ready;
    return instance;
  }

  const repo = new MemoryMonitoringRepository();
  const providers = createProviders(env);
  const capabilities = describeProviderCapabilities(providers, mode);

  // Modo LIVE local (sem PostgreSQL): 100% dados reais de APIs autorizadas, zero mock.
  if (!synthetic) {
    const coordinator = liveCoordinator(repo, providers, notify);
    let lastAwardRadarAt = 0;
    let busy = true;
    // Radar de milhas: uma única chamada Seats.aero a cada 3 h cobre GRU/GIG → principais destinos em todas as cabines.
    const awardRadar = async (now: Date) => {
      if (!capabilities.awardLive || now.getTime() - lastAwardRadarAt < AWARD_RADAR_INTERVAL_MS) return;
      lastAwardRadarAt = now.getTime();
      await coordinator.search(AWARD_RADAR_ORIGINS, undefined, { mode: "award" });
    };
    const syncOnce = async () => {
      const now = new Date();
      if (providers.cash instanceof TravelpayoutsCashProvider) {
        await syncTravelpayoutsLiveCache(repo, providers.cash, capabilities.awardLive ? null : providers.award.id, now, notify);
        void awardRadar(now).catch(() => console.error("Falha ao atualizar o radar de milhas."));
        return;
      }
      const ptax = await fetchPtax(now).catch(() => []);
      if (ptax.length) await repo.storeFx(ptax);
      const worker = new MonitoringWorker(repo, providers, {
        batchSize: 6, datesPerRun: 4, horizonDays: 60, dateStepDays: 14, seedMockHistory: false,
        onSnapshotsUpserted: notify,
      });
      await worker.runOnce();
    };

    const wake = () => {
      if (busy) return;
      busy = true;
      void syncOnce().catch(() => console.error("Falha ao atualizar tarifas reais.")).finally(() => { busy = false; });
    };

    const ensureLiveSearch: EnsureLiveSearch = async (origins, destinations, options) => {
      try { await coordinator.search(origins, destinations, options); }
      catch { console.error("Falha na busca ao vivo sob demanda."); }
    };

    const ready = (async () => {
      const now = new Date();
      await repo.ensureRoutes(LIVE_CASH_ROUTES, now);
      await syncOnce();
    })().finally(() => { busy = false; });

    let timer: ReturnType<typeof setInterval> | undefined;
    const instance: MonitoringRuntime = { version: RUNTIME_VERSION, repo, synthetic: false, ready, wake, ensureLiveSearch,
      capabilities, subscribeSnapshots, dispose: () => { if (timer) clearInterval(timer); } };
    runtimeGlobal.travelVisionMonitoring = instance;
    try {
      await ready;
      timer = setInterval(wake, 15 * 60_000);
      timer.unref();
      return instance;
    } catch (error) {
      delete runtimeGlobal.travelVisionMonitoring;
      throw error;
    }
  }

  const worker = new MonitoringWorker(repo, providers, { batchSize: 16, datesPerRun: 8, horizonDays: 113,
    dateStepDays: 14, seedMockHistory: true, onSnapshotsUpserted: notify });
  let busy = true;
  function wake() {
    if (busy) return;
    busy = true;
    void (async () => {
      await storeMockFx(repo, new Date());
      await worker.runOnce();
    })().catch(() => console.error("Falha ao atualizar a demonstração local.")).finally(() => { busy = false; });
  }

  const ready = (async () => {
    const now = new Date();
    await storeMockFx(repo, now);
    await repo.ensureRoutes(demoRoutes(), now);
    await worker.runOnce();
    await worker.runOnce();
  })().finally(() => { busy = false; });
  let timer: ReturnType<typeof setInterval> | undefined;
  const instance: MonitoringRuntime = { version: RUNTIME_VERSION, repo, synthetic, ready, wake, ensureLiveSearch: async () => {},
    capabilities, subscribeSnapshots, dispose: () => { if (timer) clearInterval(timer); } };
  runtimeGlobal.travelVisionMonitoring = instance;
  try {
    await ready;
    timer = setInterval(wake, 60_000);
    timer.unref();
    return instance;
  } catch (error) {
    delete runtimeGlobal.travelVisionMonitoring;
    throw error;
  }
}
