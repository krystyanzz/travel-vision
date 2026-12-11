import { setTimeout } from "node:timers/promises";
import { loadEnvConfig } from "@next/env";
import { demoRoutes, LIVE_CASH_ROUTES, storeMockFx } from "../src/core/db/runtime";
import { WorkerDatabaseConfigurationError } from "../src/core/db/workerRole";
import { createPostgresRepository } from "../src/core/db/postgresRepo";
import { MemoryMonitoringRepository } from "../src/core/db/memoryRepo";
import { getCommunityReportsStore } from "../src/core/awards/community";
import { DAY_MS } from "../src/core/cpm/engine";
import { fetchPtax } from "../src/core/providers/fx/bcbPtax";
import { mocksAllowed } from "../src/core/providers/mock/mockFlightProvider";
import { createProviders, providerMode } from "../src/core/providers/registry";
import { closeSharedAuxPool, getStrictRefreshLock } from "../src/core/db/searchCache";
import { TravelpayoutsCashProvider } from "../src/core/providers/cash/travelpayouts";
import { HubSweep, hubSweepConfig, type HubSweepReport } from "../src/core/scheduler/hubSweep";
import { MonitoringWorker } from "../src/core/scheduler/worker";
import { TelegramClient } from "../services/telegram-bot/src/client";
import { explorePage } from "../services/telegram-bot/src/config";
import { httpsUrl } from "../services/telegram-bot/src/messages";
import { TelegramNotificationDispatcher } from "../services/telegram-bot/src/notifications";
import { PostgresBotStore } from "../services/telegram-bot/src/postgres-store";

async function main() {
  loadEnvConfig(process.cwd());
  const env = process.env;
  const synthetic = providerMode(env) === "mock";
  if (synthetic && !mocksAllowed(env)) throw new Error("Demonstração desabilitada.");
  if (!synthetic && !env.DATABASE_URL) throw new Error("Banco de dados obrigatório no modo real.");
  const repo = env.DATABASE_URL ? createPostgresRepository(env) : new MemoryMonitoringRepository();
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  const token = env.TELEGRAM_BOT_TOKEN;
  const botStore = token && env.DATABASE_URL ? new PostgresBotStore(env) : null;
  const dispatcher = token && botStore
    ? new TelegramNotificationDispatcher(repo, botStore, new TelegramClient(token), httpsUrl(explorePage(env))) : null;
  const positiveInt = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
  };
  const providers = createProviders(env, "budget" in repo ? repo.budget : undefined);
  const worker = new MonitoringWorker(repo, providers, {
    ...(synthetic
      ? { batchSize: 16, datesPerRun: 8, dateStepDays: 14, horizonDays: 113, seedMockHistory: true }
      : {
          batchSize: positiveInt(env.WORKER_BATCH_SIZE, 15),
          monthsPerRun: positiveInt(env.WORKER_MONTHS_PER_RUN, 2),
          monthlyCashTtlSeconds: positiveInt(env.WORKER_MONTHLY_CASH_TTL_SEC, 14400),
          datesPerRun: 4,
          dateStepDays: 7,
          horizonDays: 60,
        }),
    async onSnapshotsUpserted(snapshots) {
      try { await dispatcher?.onSnapshotsUpserted(snapshots); }
      catch { console.error("Falha ao avaliar alertas do Telegram."); }
    },
  });
  // Varredura de hubs brasileiros (Travelpayouts, R$ 0/mês): pré-aquece `fare_snapshots` para o /explorar.
  const travelpayouts = providers.cash instanceof TravelpayoutsCashProvider && providers.cash.isConfigured
    ? providers.cash : undefined;
  const sweepConfig = hubSweepConfig(env, Boolean(travelpayouts) && !synthetic);
  const hubSweep = travelpayouts && sweepConfig.enabled ? new HubSweep({
    repo,
    explorer: travelpayouts,
    // Lock persistente e estrito no Neon: o worker roda com `--once` a cada 30 min, então o throttle não pode cair
    // em memória. Se o PostgreSQL falhar, o hub é pulado e a falha registrada (`lockFailures`).
    lock: env.DATABASE_URL ? getStrictRefreshLock(env) ?? undefined : undefined,
    async onSnapshotsUpserted(snapshots) {
      try { await dispatcher?.onSnapshotsUpserted(snapshots); }
      catch { console.error("Falha ao avaliar alertas do Telegram."); }
    },
  }, sweepConfig) : undefined;
  let nextSweep = 0;
  const runHubSweep = async (now: Date) => {
    if (!hubSweep || now.getTime() < nextSweep) return;
    nextSweep = now.getTime() + 15 * 60_000;
    try {
      const report: HubSweepReport = await hubSweep.run();
      if (report.hubsAttempted || report.stoppedBy) {
        console.log(`Sweep de hubs: hubs=${report.hubsAttempted}, sem_resultados=${report.hubsNoResults}, chamadas=${report.apiCalls}, `
          + `ofertas=${report.fares}, duplicadas=${report.duplicatesDropped}, rotas=${report.routesWritten}, snapshots=${report.snapshots}`
          + (report.routesFailed ? `, rotas_com_falha=${report.routesFailed}` : "")
          + (report.stoppedBy ? `, interrompido=${report.stoppedBy}` : ""));
      }
      if (report.lockFailures.length) {
        console.error(`Sweep de hubs: lock persistente indisponível; hubs pulados=${report.lockFailures.join(",")}`);
      }
    } catch {
      console.error("Falha no sweep de hubs; ciclo do worker preservado.");
    }
  };
  let nextFx = 0;
  let nextPrune = 0;
  try {
    if ("verifyWorkerRole" in repo) await repo.verifyWorkerRole();
    await botStore?.verifyWorkerRole();
    await repo.ensureRoutes(synthetic ? demoRoutes() : LIVE_CASH_ROUTES, new Date());
    console.log(`Worker iniciado (modo=${synthetic ? "mock" : "live"}, alertas_telegram=${dispatcher ? "ativos" : "inativos"}).`);
    do {
      try {
        await dispatcher?.retryPending().catch(() => console.error("Falha ao consultar retentativas do Telegram."));
        const now = new Date();
        await dispatcher?.evaluateRecentSnapshots(new Date(now.getTime() - 2 * 3_600_000))
          .catch(() => console.error("Falha ao avaliar snapshots recentes para alertas do Telegram."));
        if (now.getTime() >= nextFx) {
          if (synthetic) {
            await storeMockFx(repo, now);
            nextFx = now.getTime() + DAY_MS / 4;
          } else {
            const rates = await fetchPtax(now);
            await repo.storeFx(rates);
            nextFx = now.getTime() + (rates.length ? DAY_MS / 4 : 900_000);
          }
        }
        const count = await worker.runOnce();
        await runHubSweep(now);
        const shouldPrune = process.argv.includes("--prune")
          || (process.argv.includes("--once") ? now.getUTCHours() === 3 : now.getTime() >= nextPrune);
        if (repo.pruneStaleData && shouldPrune) {
          try {
            const pruned = await repo.pruneStaleData(new Date(), {
              historyRetentionDays: 90,
              inactiveSnapshotDays: 7,
              expiredGraceHours: 24,
            });
            nextPrune = now.getTime() + 6 * 3600_000;
            if (pruned.deactivatedSnapshots || pruned.deletedInactiveSnapshots || pruned.deletedHistory) {
              console.log(
                `Purga concluída: desativados=${pruned.deactivatedSnapshots}, removidos=${pruned.deletedInactiveSnapshots}, historico_90d=${pruned.deletedHistory}`,
              );
            }
            try {
              const expiredReports = await getCommunityReportsStore(env).purgeExpired(new Date());
              if (expiredReports > 0) {
                console.log(`Purga de relatos comunitários expirados: ${expiredReports}`);
              }
            } catch {
              // Ignora se a store comunitária não estiver disponível neste ambiente.
            }
          } catch {
            console.error("Falha na purga de snapshots/histórico; coleta preservada.");
          }
        }
        if (process.argv.includes("--once")) {
          console.log("Tarifas atualizadas: " + count);
          return;
        }
        if (count) continue;
      } catch {
        if (process.argv.includes("--once")) throw new Error("Falha ao atualizar tarifas.");
        console.error("Falha no ciclo do worker. Nova tentativa em 30 segundos.");
      }
      await setTimeout(30_000, undefined, { signal: stop.signal }).catch(error => {
        if (!stop.signal.aborted) throw error;
      });
    } while (!stop.signal.aborted);
  } finally {
    // O pool auxiliar pode ter sido aberto pelo sweep, pela purga comunitária (`--prune`) ou pelo rate limit:
    // fecha sempre que existir, independentemente do sweep estar ligado.
    await Promise.all([repo.close(), botStore?.close(), closeSharedAuxPool()]);
  }
}

main().catch(error => {
  if (error instanceof WorkerDatabaseConfigurationError) console.error(error.message);
  else console.error("Falha no worker de monitoramento. Verifique o modo, o banco de dados e as migrações.");
  process.exitCode = 1;
});
