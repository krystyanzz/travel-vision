import type { RouteInput, MonitoringRepository, SnapshotRecord } from "./repository";
import { MemoryMonitoringRepository } from "./memoryRepo";
import { createPostgresRepository } from "./postgresRepo";
import { mockFx, mocksAllowed, MOCK_CABINS, MOCK_ROUTES } from "../providers/mock/mockFlightProvider";
import { createProviders, providerMode } from "../providers/registry";
import { MonitoringWorker } from "../scheduler/worker";

export class MonitoringUnavailable extends Error {}

export function demoRoutes(): RouteInput[] {
  return MOCK_ROUTES.flatMap(([origin, destination, region]) => MOCK_CABINS.map(cabin => ({ origin, destination, region, cabin })));
}

export async function storeMockFx(repository: MonitoringRepository, now: Date) {
  const midnight = new Date(now.toISOString().slice(0, 10));
  await repository.storeFx(Object.entries(mockFx(midnight)).map(([currency, quote]) => ({
    currency, buy: quote.sell, sell: quote.sell, quotedAt: quote.quotedAt, isSynthetic: true, bulletin: "Fechamento",
  })));
}

interface MonitoringRuntime {
  repo: MonitoringRepository;
  synthetic: boolean;
  ready: Promise<void>;
  wake: () => void;
  subscribeSnapshots: (callback: (snapshots: SnapshotRecord[]) => Promise<void>) => void;
}

const runtimeGlobal = globalThis as typeof globalThis & { travelVisionMonitoring?: MonitoringRuntime };

export async function monitoringRuntime(): Promise<MonitoringRuntime> {
  const existing = runtimeGlobal.travelVisionMonitoring;
  if (existing) {
    await existing.ready;
    return existing;
  }
  const env = process.env;
  const synthetic = providerMode(env) === "mock";
  if (synthetic && !mocksAllowed(env)) throw new MonitoringUnavailable("Dados de demonstração desabilitados neste ambiente.");
  if (!env.DATABASE_URL && !synthetic) throw new MonitoringUnavailable("Banco de dados de monitoramento não configurado.");
  if (env.DATABASE_URL) {
    const repo = createPostgresRepository(env);
    const ready = repo.verifyWorkerRole().catch(async error => {
      delete runtimeGlobal.travelVisionMonitoring;
      await repo.close();
      throw error;
    });
    const instance = { repo, synthetic, ready,
      wake: () => {}, subscribeSnapshots: () => {} };
    runtimeGlobal.travelVisionMonitoring = instance;
    await ready;
    return instance;
  }

  const repo = new MemoryMonitoringRepository();
  const providers = createProviders(env);
  let subscriber: Parameters<MonitoringRuntime["subscribeSnapshots"]>[0] | undefined;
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
  const instance: MonitoringRuntime = { repo, synthetic, ready, wake, subscribeSnapshots: callback => { subscriber = callback; } };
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
