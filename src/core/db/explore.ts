import type { ExploreQuery, ExploreResponse, FareKind, FxRates, ProviderStatus } from "../contracts";
import { DAY_MS, DealScoringEngine } from "../cpm/engine";
import { priceHistory } from "../scheduler/history";
import { afterCursor, compareRank, matchesScore, type HistorySample, type MonitoringRepository,
  type RouteInput, type RouteState, type SnapshotQuery, type SnapshotRecord } from "./repository";
import { demoRoutes } from "./runtime";

const cursorFor = (row: SnapshotRecord) => row.scoring.dealScore.total + ":" + row.id;
const maxDate = (dates: (string | null)[]) => dates.reduce<string | null>((max, date) => date && (!max || date > max) ? date : max, null);
const minDate = (dates: string[]) => dates.reduce<string | null>((min, date) => !min || date < min ? date : min, null);
const labels: Record<string, string> = { smiles: "Smiles", latam_pass: "LATAM Pass", azul_fidelidade: "Azul Fidelidade",
  aeroplan: "Aeroplan", avios: "Avios", tap: "TAP Miles&Go", flyingblue: "Flying Blue",
  aadvantage: "AAdvantage", united: "United MileagePlus", lifemiles: "LifeMiles" };

async function rescoredPage(repo: MonitoringRepository, query: SnapshotQuery, fx: FxRates, now: Date) {
  const engine = new DealScoringEngine(() => now);
  let page: SnapshotRecord[] = [];
  let cursor: string | undefined;
  const size = 100;
  for (;;) {
    const rows = await repo.listSnapshots({ ...query, cursor, limit: size, minDealScore: undefined, verdict: undefined });
    const batch = rows.slice(0, size);
    const adjusted = batch.map(row => row.fare.kind === "cash" ? row : ({
      ...row, scoring: engine.evaluate({ fare: row.fare, cash: row.comparison, fx, history: row.historyStats,
        userCpmCostBrl: query.userCpmCostBrl, minRouteDurationMin: row.minRouteDurationMin }),
    })).filter(row => matchesScore(row, query) && afterCursor(row, query.cursor));
    page = [...page, ...adjusted].sort(compareRank).slice(0, query.limit + 1);
    if (rows.length <= size) return page;
    cursor = cursorFor(batch[batch.length - 1]);
  }
}

function channelState(kind: FareKind, routes: RouteState[]) {
  const values = routes.map(route => kind === "cash" ? {
    providerId: route.cashProviderId, lastStatus: route.lastCashStatus, fetchedAt: route.lastCashFetchedAt,
    nextRefreshAt: route.nextCashRefreshAt,
  } : { providerId: route.awardProviderId, lastStatus: route.lastAwardStatus, fetchedAt: route.lastAwardFetchedAt,
    nextRefreshAt: route.nextAwardRefreshAt });
  const lastStatus = aggregateStatus(values.map(value => value.lastStatus));
  const relevant = values.filter(value => value.lastStatus === lastStatus);
  const providerId = relevant.sort((a, b) => (b.fetchedAt ?? "").localeCompare(a.fetchedAt ?? ""))[0]?.providerId ?? null;
  return { providerId, lastStatus, updatedAt: maxDate(values.map(value => value.fetchedAt)),
    nextRefreshAt: minDate(values.map(value => value.nextRefreshAt)) };
}
function aggregateStatus(statuses: (ProviderStatus | null)[]): ProviderStatus | null {
  if (statuses.includes("PROVIDER_ERROR")) return "PROVIDER_ERROR";
  if (statuses.includes("OK")) return "OK";
  if (statuses.includes("NO_RESULTS")) return "NO_RESULTS";
  return null;
}

function requestedRoutes(query: SnapshotQuery, routes: RouteState[]): RouteInput[] {
  if (!query.origins || !query.destinations) return routes.slice(0, 20).map(route => ({
    ...route, departFrom: query.departFrom ?? route.departFrom, departTo: query.departTo ?? route.departTo,
  }));
  const seeds = demoRoutes();
  const cabins = query.cabin ? [query.cabin] : [...new Set(routes.map(route => route.cabin)), "economy" as const];
  const result: RouteInput[] = [];
  for (const origin of query.origins) {
    for (const destination of query.destinations) {
      if (origin === destination) continue;
      const region = seeds.find(seed => seed.origin === origin && seed.destination === destination)?.region;
      if (query.region && region !== query.region) continue;
      for (const cabin of new Set(cabins)) result.push({ origin, destination, cabin, region,
        departFrom: query.departFrom ?? query.today, departTo: query.departTo ?? query.departFrom });
    }
  }
  return result.slice(0, 80);
}

function formatOffer(record: SnapshotRecord, samples: HistorySample[]) {
  const { fare, scoring } = record;
  const id = Number(record.id);
  return { ...scoring, id: Number.isSafeInteger(id) ? id : record.id, kind: fare.kind,
    providerId: fare.providerId, origin: fare.origin, destination: fare.destination, departDate: fare.departDate,
    returnDate: fare.returnDate, cabin: fare.cabin, departAt: fare.departAt, arriveAt: fare.arriveAt,
    program: fare.kind === "award" ? fare.program : undefined,
    programName: fare.kind === "award" && Object.hasOwn(labels, fare.program) ? labels[fare.program] : undefined,
    isSynthetic: fare.isSynthetic, availability: fare.availability,
    operatingCarriers: fare.operatingCarriers, flightNumbers: fare.flightNumbers,
    stops: fare.stops, durationMin: fare.durationMin, seatsAvailable: fare.seatsAvailable,
    deepLink: fare.deepLink, observedAt: fare.observedAt, priceHistory: priceHistory(samples, fare),
  };
}

export async function exploreCached(repo: MonitoringRepository, synthetic: boolean, query: ExploreQuery,
  now = new Date()): Promise<ExploreResponse> {
  const today = now.toISOString().slice(0, 10);
  const request = { ...query, synthetic, today };
  const fx = await repo.latestFx(now, synthetic);
  const [page, routes] = await Promise.all([
    query.userCpmCostBrl === undefined ? repo.listSnapshots(request) : rescoredPage(repo, request, fx, now),
    repo.routeStates(query),
  ]);
  const hasMore = page.length > query.limit;
  const records = page.slice(0, query.limit);
  const cash = channelState("cash", routes);
  const award = channelState("award", routes);
  const channels = query.mode === "both" ? [cash, award] : [query.mode === "cash" ? cash : award];
  const simulateError = synthetic && query.simulateError;
  const providerStatus = simulateError ? "PROVIDER_ERROR" : aggregateStatus(channels.map(channel => channel.lastStatus));
  const updatedAt = maxDate([...channels.map(channel => channel.updatedAt), ...records.map(row => row.fare.observedAt)]);
  const nextRefreshAt = minDate(channels.flatMap(channel => channel.nextRefreshAt ? [channel.nextRefreshAt] : []));
  const stale = providerStatus === "PROVIDER_ERROR" || records.some(row => Date.parse(row.expiresAt) <= now.getTime())
    || !!nextRefreshAt && Date.parse(nextRefreshAt) <= now.getTime() && !!updatedAt;
  const status = stale && (updatedAt || records.length) ? "stale" : updatedAt || records.length ? "fresh" : "miss";
  const shouldQueue = !simulateError && (status !== "fresh" || (!records.length && !query.cursor && providerStatus !== "NO_RESULTS"));
  const [observations, refreshQueued] = await Promise.all([
    repo.history({ routeIds: [...new Set(records.map(row => row.routeId))], until: now,
      since: new Date(now.getTime() - 90 * DAY_MS), synthetic }),
    shouldQueue && (!query.departTo || query.departTo >= today)
      ? repo.prioritizeRoutes(requestedRoutes(request, routes), now, query.mode) : Promise.resolve(false),
  ]);
  const byRoute = new Map<string, HistorySample[]>();
  for (const row of observations) {
    const samples = byRoute.get(row.routeId) ?? [];
    samples.push(row);
    byRoute.set(row.routeId, samples);
  }
  return {
    query: { ...query }, items: records.map(row => formatOffer(row, byRoute.get(row.routeId) ?? [])), fx,
    cache: { status, updatedAt, cacheAgeSec: updatedAt ? Math.max(0, Math.floor((now.getTime() - Date.parse(updatedAt)) / 1000)) : null,
      providerStatus, isSynthetic: synthetic,
      ...(providerStatus === "PROVIDER_ERROR" ? { errorMessage: records.length
        ? "Fonte temporariamente indisponível. Exibindo os últimos registros."
        : "Fonte temporariamente indisponível." } : {}),
      cashUpdatedAt: cash.updatedAt, awardUpdatedAt: award.updatedAt,
      nextRefreshAt, refreshQueued, providerStates: {
        cash: { providerId: cash.providerId, lastStatus: simulateError && query.mode !== "award" ? "PROVIDER_ERROR" : cash.lastStatus },
        award: { providerId: award.providerId, lastStatus: simulateError && query.mode !== "cash" ? "PROVIDER_ERROR" : award.lastStatus },
      },
    },
    pagination: { limit: query.limit, hasMore, nextCursor: hasMore ? cursorFor(records[records.length - 1]) : null },
    generatedAt: now.toISOString(),
  };
}
