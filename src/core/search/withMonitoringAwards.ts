import type { ProviderCapabilities } from "../contracts";
import type { MonitoringRepository } from "../db/repository";
import { monitoringRuntime } from "../db/runtime";
import type { Store } from "../robots/store";
import { airportsFor, searchFlights, type FlightQuery, type SearchResponse } from "./flights";
import { mergeMonitoringAwardsIntoSearch } from "./mergeAwards";

export interface SearchMonitoringOptions {
  repo?: MonitoringRepository;
  capabilities?: ProviderCapabilities;
  now?: Date;
}

const DEFAULT_INJECTED_CAPS: ProviderCapabilities = {
  mode: "live",
  awardLive: false,
  premiumCashLive: false,
  economyCashLive: true,
  activeAwardProvider: null,
  activeCashProviders: ["travelpayouts"],
};

/**
 * Executa a busca consolidada na base de robôs e mescla snapshots reais (dinheiro e milhas)
 * já coletados pelo MonitoringRuntime no PostgreSQL, mantendo consistência com `/explorar`.
 */
export async function searchWithMonitoringAwards(
  store: Store,
  query: FlightQuery,
  options: SearchMonitoringOptions = {},
): Promise<SearchResponse> {
  const base = searchFlights(store, query);
  try {
    let repo = options.repo;
    let capabilities = options.capabilities;
    if (!repo) {
      const runtime = await monitoringRuntime();
      const anyLive =
        runtime.capabilities.awardLive ||
        runtime.capabilities.economyCashLive ||
        runtime.capabilities.premiumCashLive;
      if (!anyLive) return base;
      repo = runtime.repo;
      capabilities = runtime.capabilities;
    } else {
      capabilities ??= DEFAULT_INJECTED_CAPS;
    }
    const now = options.now ?? new Date();
    const origins = airportsFor(query.origin);
    const destinations = airportsFor(query.destination);
    const cabinFilter = query.cabin !== "any" ? { cabin: query.cabin } : {};
    const routeGroups = await Promise.all([
      repo.routeStates({ origins, destinations, ...cabinFilter }),
      ...(query.returnDate ? [repo.routeStates({ origins: destinations, destinations: origins, ...cabinFilter })] : []),
    ]);
    const uniqueRoutes = new Map(routeGroups.flat().map((r) => [r.id, r]));
    const routes = [...uniqueRoutes.values()];
    if (!routes.length) return base;
    const [snapshotsByRoute, fx] = await Promise.all([
      Promise.all(routes.map((r) => repo.routeSnapshots(r.id))),
      repo.latestFx(now, capabilities.mode === "mock"),
    ]);
    return mergeMonitoringAwardsIntoSearch(base, snapshotsByRoute.flat(), fx, capabilities, now);
  } catch {
    return { ...base, coverageWarning: "Cobertura parcial. Não foi possível consultar todas as fontes de tarifas." };
  }
}
