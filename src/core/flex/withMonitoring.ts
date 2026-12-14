import { monitoringRuntime } from "../db/runtime";
import type { DailyCashRow, MonitoringRepository } from "../db/repository";
import type { Store } from "../robots/store";
import { airportsFor } from "../search/flights";
import { addDays, computeWindows, type FlexQuery, type FlexResult, type OneWayPrice } from "./engine";
import { loadFlexData } from "./load";

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function dailyRowsToOneWay(rows: DailyCashRow[]): OneWayPrice[] {
  return rows.map((row) => ({
    date: row.departDate,
    brl: row.cashBrl,
    stops: row.stops,
    carrier: row.carrier,
    sourceId: row.providerId,
    observedAt: row.observedAt,
    key: row.fingerprint,
  }));
}

export interface FlexMonitoringOptions {
  repo?: MonitoringRepository;
  synthetic?: boolean;
  today?: string;
}

/**
 * Executa a busca de férias flexíveis combinando o SQLite local com o menor preço diário
 * em Econômica monitorado no PostgreSQL (Neon), sem corte por deal_score nem mistura de cabines.
 */
export async function flexSearchWithMonitoring(
  store: Store,
  q: FlexQuery,
  options: FlexMonitoringOptions = {},
): Promise<FlexResult> {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const data = loadFlexData(store, q);
  try {
    let repo = options.repo;
    let synthetic = options.synthetic ?? false;
    if (!repo) {
      const runtime = await monitoringRuntime();
      if (!runtime.capabilities.economyCashLive && !runtime.capabilities.premiumCashLive) {
        return computeWindows(q, data, today);
      }
      repo = runtime.repo;
      synthetic = runtime.synthetic;
    }

    if (!repo.dailyLowestCash) return computeWindows(q, data, today);

    const from = `${q.fromMonth}-01`;
    const to = lastDayOfMonth(q.toMonth);
    const revTo = addDays(to, q.maxDays);
    const origins = airportsFor(q.origin);
    const destinations = airportsFor(q.destination);

    const [fwdRows, revRows] = await Promise.all([
      repo.dailyLowestCash({
        origins,
        destinations,
        cabin: "economy",
        departFrom: from,
        departTo: to,
        today,
        synthetic,
        directOnly: q.directOnly === true,
      }),
      repo.dailyLowestCash({
        origins: destinations,
        destinations: origins,
        cabin: "economy",
        departFrom: from,
        departTo: revTo,
        today,
        synthetic,
        directOnly: q.directOnly === true,
      }),
    ]);

    return computeWindows(
      q,
      {
        outbound: [...data.outbound, ...dailyRowsToOneWay(fwdRows)],
        inbound: [...data.inbound, ...dailyRowsToOneWay(revRows)],
        roundTrips: data.roundTrips,
      },
      today,
    );
  } catch {
    return { ...computeWindows(q, data, today), coverageWarning: "Cobertura parcial. Algumas fontes de preços estão indisponíveis." };
  }
}
