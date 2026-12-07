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
 * Menor preço real por dia (só ida) mesclando o banco SQLite local com snapshots reais
 * persistidos no Neon PostgreSQL.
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

    const sorted = [...months].sort();
    const departFrom = `${sorted[0]}-01`;
    const departTo = lastDayOfMonth(sorted[sorted.length - 1]);
    const today = options.today ?? new Date().toISOString().slice(0, 10);

    const snaps = await repo.listSnapshots({
      origins: airportsFor(origin),
      destinations: airportsFor(destination),
      mode: "cash",
      departFrom,
      departTo,
      limit: 400,
      lookahead: false,
      synthetic,
      today,
    });

    for (const snap of snaps) {
      const fare = snap.fare;
      if (fare.kind !== "cash" || fare.returnDate) continue;
      const month = fare.departDate.slice(0, 7);
      if (!months.includes(month)) continue;
      const brl = snap.scoring.pricing.cashBrl;
      if (brl == null || brl <= 0) continue;
      if (out[fare.departDate] === undefined || brl < out[fare.departDate]) {
        out[fare.departDate] = brl;
      }
    }
  } catch {
    // Mantém dados do store local sem interromper o calendário.
  }
  return out;
}
