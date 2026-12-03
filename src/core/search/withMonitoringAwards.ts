import { monitoringRuntime } from "../db/runtime";
import type { Store } from "../robots/store";
import { airportsFor, searchFlights, type FlightQuery, type SearchResponse } from "./flights";
import { mergeMonitoringAwardsIntoSearch } from "./mergeAwards";

/**
 * Executa a busca consolidada na base de robôs e mescla snapshots reais (dinheiro e milhas)
 * já coletados pelo MonitoringRuntime no PostgreSQL, mantendo consistência com `/explorar`.
 */
export async function searchWithMonitoringAwards(store: Store, query: FlightQuery): Promise<SearchResponse> {
  const base = searchFlights(store, query);
  try {
    const runtime = await monitoringRuntime();
    const anyLive =
      runtime.capabilities.awardLive ||
      runtime.capabilities.economyCashLive ||
      runtime.capabilities.premiumCashLive;
    if (!anyLive) return base;
    const now = new Date();
    const routes = await runtime.repo.routeStates({
      origins: airportsFor(query.origin),
      destinations: airportsFor(query.destination),
      ...(query.cabin !== "any" ? { cabin: query.cabin } : {}),
    });
    if (!routes.length) return base;
    const [snapshotsByRoute, fx] = await Promise.all([
      Promise.all(routes.map((r) => runtime.repo.routeSnapshots(r.id))),
      runtime.repo.latestFx(now, false),
    ]);
    return mergeMonitoringAwardsIntoSearch(base, snapshotsByRoute.flat(), fx, runtime.capabilities, now);
  } catch {
    return base;
  }
}
