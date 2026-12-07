import { monitoringRuntime } from "../db/runtime";
import type { MonitoringRepository } from "../db/repository";
import type { Store } from "../robots/store";
import { airportsFor, dayPrices } from "./flights";

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export interface MonitoringCalendarOptions {
  repo?: MonitoringRepository;
  synthetic?: boolean;
  today?: string;
}

/**
 * Menor preço real por dia em Econômica (só ida), mesclando o SQLite local com
 * a consulta diária dedicada no Neon PostgreSQL (sem corte por deal_score nem mistura de cabines).
 */
export async function dayPricesWithMonitoring(
  store: Store,
  origin: string,
  destination: string,
  months: readonly string[],
  options: MonitoringCalendarOptions = {},
): Promise<Record<string, number>> {
  const out = { ...dayPrices(store, origin, destination, [...months]) };
  if (!months.length) return out;
  try {
    let repo = options.repo;
    let synthetic = options.synthetic ?? false;
    if (!repo) {
      const runtime = await monitoringRuntime();
      if (!runtime.capabilities.economyCashLive && !runtime.capabilities.premiumCashLive) return out;
      repo = runtime.repo;
      synthetic = runtime.synthetic;
    }

    if (!repo.dailyLowestCash) return out;

    const sorted = [...months].sort();
    const departFrom = `${sorted[0]}-01`;
    const departTo = lastDayOfMonth(sorted[sorted.length - 1]);
    const today = options.today ?? new Date().toISOString().slice(0, 10);

    const rows = await repo.dailyLowestCash({
      origins: airportsFor(origin),
      destinations: airportsFor(destination),
      cabin: "economy",
      departFrom,
      departTo,
      today,
      synthetic,
    });

    for (const row of rows) {
      const month = row.departDate.slice(0, 7);
      if (!months.includes(month)) continue;
      if (out[row.departDate] === undefined || row.cashBrl < out[row.departDate]) {
        out[row.departDate] = row.cashBrl;
      }
    }
  } catch {
    // Mantém dados do store local sem interromper o calendário.
  }
  return out;
}
