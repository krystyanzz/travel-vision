import { createHash } from "node:crypto";
import type { NormalizedCashFare } from "../contracts";
import { DAY_MS, DealScoringEngine } from "../cpm/engine";
import { fetchPtax } from "../providers/fx/bcbPtax";
import { TravelpayoutsCashProvider } from "../providers/cash/travelpayouts";
import { mockFx, mocksAllowed, MOCK_CABINS, MOCK_ROUTES } from "../providers/mock/mockFlightProvider";
import { createProviders, providerMode } from "../providers/registry";
import { MonitoringWorker } from "../scheduler/worker";
import { historyStats } from "../scheduler/history";
import { MemoryMonitoringRepository } from "./memoryRepo";
import { createPostgresRepository } from "./postgresRepo";
import type { HistorySample, MonitoringRepository, RouteInput, SnapshotRecord, SnapshotWrite } from "./repository";

export class MonitoringUnavailable extends Error {}

export function demoRoutes(): RouteInput[] {
  return MOCK_ROUTES.flatMap(([origin, destination, region]) => MOCK_CABINS.map(cabin => ({ origin, destination, region, cabin })));
}

const LIVE_CASH_ROUTES: RouteInput[] = [
  { origin: "GRU", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "GIG", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "MAD", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "CDG", region: "Europa", cabin: "economy" },
  { origin: "GRU", destination: "MIA", region: "EUA", cabin: "economy" },
  { origin: "GIG", destination: "MIA", region: "EUA", cabin: "economy" },
  { origin: "GRU", destination: "MCO", region: "EUA", cabin: "economy" },
  { origin: "GRU", destination: "SCL", region: "América do Sul", cabin: "economy" },
  { origin: "GRU", destination: "EZE", region: "América do Sul", cabin: "economy" },
  { origin: "CWB", destination: "GRU", region: "Brasil", cabin: "economy" },
  { origin: "CWB", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "POA", destination: "GRU", region: "Brasil", cabin: "economy" },
  { origin: "POA", destination: "LIS", region: "Europa", cabin: "economy" },
  { origin: "VIX", destination: "GRU", region: "Brasil", cabin: "economy" },
  { origin: "BSB", destination: "GRU", region: "Brasil", cabin: "economy" },
  { origin: "CNF", destination: "GRU", region: "Brasil", cabin: "economy" },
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

const cashFingerprint = (fare: NormalizedCashFare) =>
  createHash("sha256")
    .update(JSON.stringify([fare.providerId, fare.kind, fare.origin, fare.destination, fare.cabin, fare.departDate, fare.sourceKey]))
    .digest("hex");

async function syncTravelpayoutsLiveCache(
  repo: MonitoringRepository,
  cashProvider: TravelpayoutsCashProvider,
  awardProviderId: string,
  now: Date,
  onSnapshots?: (snapshots: SnapshotRecord[]) => Promise<void>,
) {
  const ptax = await fetchPtax(now).catch(() => []);
  if (ptax.length) await repo.storeFx(ptax);
  const fx = await repo.latestFx(now, false);
  const months = nextMonths(now, 2);
  const claims = await repo.claim(LIVE_CASH_ROUTES.length, "local-live-travelpayouts", now);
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
            award: {
              providerId: awardProviderId,
              status: "NO_RESULTS",
              fetchedAt: now.toISOString(),
              nextRefreshAt,
              nextDate: null,
              consecutiveFailures: 0,
            },
          },
        },
        now,
      );
      if (saved && saved.length) await onSnapshots?.(saved);
    }),
  );
}

interface MonitoringRuntime {
  repo: MonitoringRepository;
  synthetic: boolean;
  ready: Promise<void>;
  wake: () => void;
  ensureLiveSearch: (origins?: string[], destinations?: string[]) => Promise<void>;
  subscribeSnapshots: (callback: (snapshots: SnapshotRecord[]) => Promise<void>) => void;
}

const runtimeGlobal = globalThis as typeof globalThis & { travelVisionMonitoring?: MonitoringRuntime };

export async function monitoringRuntime(): Promise<MonitoringRuntime> {
  const existing = runtimeGlobal.travelVisionMonitoring;
  if (existing && typeof existing.ensureLiveSearch === "function") {
    await existing.ready;
    return existing;
  }
  const env = process.env;
  const synthetic = providerMode(env) === "mock";
  if (synthetic && !mocksAllowed(env)) throw new MonitoringUnavailable("Dados de demonstração desabilitados neste ambiente.");
  if (!env.DATABASE_URL && !synthetic && env.NODE_ENV === "production") {
    throw new MonitoringUnavailable("Banco de dados de monitoramento não configurado.");
  }
  if (env.DATABASE_URL) {
    const repo = createPostgresRepository(env);
    const ready = repo.verifyWorkerRole().catch(async error => {
      delete runtimeGlobal.travelVisionMonitoring;
      await repo.close();
      throw error;
    });
    const instance = { repo, synthetic, ready,
      wake: () => {}, ensureLiveSearch: async () => {}, subscribeSnapshots: () => {} };
    runtimeGlobal.travelVisionMonitoring = instance;
    await ready;
    return instance;
  }

  const repo = new MemoryMonitoringRepository();
  const providers = createProviders(env);
  let subscriber: Parameters<MonitoringRuntime["subscribeSnapshots"]>[0] | undefined;

  // Modo LIVE local (sem PostgreSQL): 100% dados reais de APIs autorizadas, zero mock.
  if (!synthetic) {
    let busy = true;
    const syncOnce = async () => {
      const now = new Date();
      if (providers.cash instanceof TravelpayoutsCashProvider) {
        await syncTravelpayoutsLiveCache(repo, providers.cash, providers.award.id, now, async snapshots => {
          try { await subscriber?.(snapshots); }
          catch { console.error("Falha ao avaliar alertas do cache local."); }
        });
        return;
      }
      const ptax = await fetchPtax(now).catch(() => []);
      if (ptax.length) await repo.storeFx(ptax);
      const worker = new MonitoringWorker(repo, providers, {
        batchSize: 6, datesPerRun: 4, horizonDays: 60, dateStepDays: 14, seedMockHistory: false,
        async onSnapshotsUpserted(snapshots) {
          try { await subscriber?.(snapshots); }
          catch { console.error("Falha ao avaliar alertas do cache local."); }
        },
      });
      await worker.runOnce();
    };

    const wake = () => {
      if (busy) return;
      busy = true;
      void syncOnce().catch(() => console.error("Falha ao atualizar tarifas reais.")).finally(() => { busy = false; });
    };

    const onDemandSyncedAt = new Map<string, number>();
    const ensureLiveSearch = async (origins?: string[], destinations?: string[]) => {
      if (!(providers.cash instanceof TravelpayoutsCashProvider)) return;
      const cashProvider = providers.cash;
      const now = new Date();
      const origList = origins?.length ? origins.slice(0, 3) : ["GRU", "GIG"];
      const destList = destinations?.length ? destinations.slice(0, 3) : [undefined];
      const pairs: Array<[string, string | undefined]> = [];
      for (const o of origList) {
        for (const d of destList) {
          const key = `${o}->${d ?? "*"}`;
          const last = onDemandSyncedAt.get(key) ?? 0;
          if (now.getTime() - last < 15 * 60_000) continue;
          onDemandSyncedAt.set(key, now.getTime());
          pairs.push([o, d]);
        }
      }
      if (!pairs.length) return;

      const fx = await repo.latestFx(now, false);
      const engine = new DealScoringEngine(() => now);
      const nextRefreshAt = new Date(now.getTime() + 15 * 60_000).toISOString();
      const expiresAt = new Date(now.getTime() + 6 * 3600_000).toISOString();

      await Promise.allSettled(
        pairs.slice(0, 4).map(async ([origin, destination]) => {
          const result = await cashProvider.fetchExploreFares(origin, destination, 25, 2);
          if (result.status !== "OK" || !result.fares.length) return;

          // Agrupa tarifas reais por par origem→destino retornado
          const byPair = new Map<string, NormalizedCashFare[]>();
          for (const fare of result.fares) {
            const pairKey = `${fare.origin}:${fare.destination}`;
            const bucket = byPair.get(pairKey) ?? [];
            bucket.push(fare);
            byPair.set(pairKey, bucket);
          }

          const routeInputs: RouteInput[] = [...byPair.keys()].map(pairKey => {
            const [orig, dest] = pairKey.split(":");
            return { origin: orig, destination: dest, region: "Explorar", cabin: "economy" };
          });
          await repo.ensureRoutes(routeInputs, now);
          const claims = await repo.claim(routeInputs.length + 20, `on-demand-${origin}`, now);

          for (const claim of claims) {
            const fares = byPair.get(`${claim.origin}:${claim.destination}`);
            if (!fares?.length) continue;
            const durations = fares.map(f => f.durationMin).filter((d): d is number => typeof d === "number" && d > 0);
            const minRouteDurationMin = durations.length ? Math.min(...durations) : undefined;
            const samples: HistorySample[] = fares.map(fare => ({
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
            const stats = samples.length >= 3 && fares[0] ? historyStats(samples, fares[0]) : undefined;
            const snapshots: SnapshotWrite[] = fares.map(fare => ({
              routeId: claim.id,
              fingerprint: cashFingerprint(fare),
              fare,
              scoring: engine.evaluate({ fare, fx, history: stats, minRouteDurationMin }),
              historyStats: stats,
              minRouteDurationMin,
              expiresAt,
            }));
            await repo.finish(
              claim,
              {
                snapshots,
                invalidate: [],
                history: samples,
                updates: {
                  cash: {
                    providerId: cashProvider.id,
                    status: "OK",
                    fetchedAt: now.toISOString(),
                    nextRefreshAt,
                    nextDate: null,
                    consecutiveFailures: 0,
                  },
                  award: {
                    providerId: providers.award.id,
                    status: "NO_RESULTS",
                    fetchedAt: now.toISOString(),
                    nextRefreshAt,
                    nextDate: null,
                    consecutiveFailures: 0,
                  },
                },
              },
              now,
            );
          }
        }),
      );
    };

    const ready = (async () => {
      const now = new Date();
      await repo.ensureRoutes(LIVE_CASH_ROUTES, now);
      await syncOnce();
    })().finally(() => { busy = false; });

    const instance: MonitoringRuntime = { repo, synthetic: false, ready, wake, ensureLiveSearch, subscribeSnapshots: callback => { subscriber = callback; } };
    runtimeGlobal.travelVisionMonitoring = instance;
    try {
      await ready;
      const timer = setInterval(wake, 15 * 60_000);
      timer.unref();
      return instance;
    } catch (error) {
      delete runtimeGlobal.travelVisionMonitoring;
      throw error;
    }
  }

  const worker = new MonitoringWorker(repo, providers, { batchSize: 16, datesPerRun: 8, horizonDays: 113,
    dateStepDays: 14, seedMockHistory: true, async onSnapshotsUpserted(snapshots) {
      try { await subscriber?.(snapshots); }
      catch { console.error("Falha ao avaliar alertas da demonstração local."); }
    } });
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
  const instance: MonitoringRuntime = { repo, synthetic, ready, wake, ensureLiveSearch: async () => {}, subscribeSnapshots: callback => { subscriber = callback; } };
  runtimeGlobal.travelVisionMonitoring = instance;
  try {
    await ready;
    const timer = setInterval(wake, 60_000);
    timer.unref();
    return instance;
  } catch (error) {
    delete runtimeGlobal.travelVisionMonitoring;
    throw error;
  }
}
