import type { Cabin, FareItem, ProviderCapabilities, Verdict } from "../contracts";
import { exploreCached, SYNTHETIC_CAPABILITIES } from "../db/explore";
import type { MonitoringRepository, RouteState } from "../db/repository";
import { PROGRAMS, TRANSFER_ROUTES } from "../miles/programs";
import type { V1AvailabilityQuery, V1CalendarQuery, V1RoutesQuery } from "./contracts";
import { expandLocations } from "./regions";

export interface BankTransferOption {
  from: string;
  fromName: string;
  ratio: number;
  ratioLabel: string;
  pointsNeeded: number;
  minPoints?: number;
  verified: boolean;
  sourceUrl: string;
  note?: string;
}

export interface V1AvailabilityOffer extends FareItem {
  transferOptions: BankTransferOption[];
}

export interface V1CalendarDay {
  date: string;
  lowestMiles: number | null;
  bestProgram: string | null;
  bestProgramName: string | null;
  awardTaxesBrl: number | null;
  seatsAvailable: number | null;
  directAward: boolean;
  awardAvailability: FareItem["availability"] | null;
  lowestCashBrl: number | null;
  directCash: boolean;
  bestVerdict: Verdict | null;
  bestDealScore: number | null;
  cpmAchievedBrl: number | null;
  transferOptions: BankTransferOption[];
}

const BANK_NAMES = new Map(PROGRAMS.filter((p) => p.kind === "banco").map((p) => [p.id, p.name]));

function canonicalTransferTarget(program: string): string {
  if (["iberia", "british_airways", "qatar", "aerlingus", "avios"].includes(program)) return "avios";
  return program;
}

export function transferOptionsForProgram(program: string | undefined, miles: number | null): BankTransferOption[] {
  if (!program || !miles || miles <= 0) return [];
  const target = canonicalTransferTarget(program);
  return TRANSFER_ROUTES.filter((route) => route.to === target).map((route) => ({
    from: route.from,
    fromName: BANK_NAMES.get(route.from) ?? route.from,
    ratio: route.ratio,
    ratioLabel: route.ratioLabel,
    pointsNeeded: Math.ceil(miles / route.ratio),
    ...(route.minPoints !== undefined ? { minPoints: route.minPoints } : {}),
    verified: route.verified,
    sourceUrl: route.sourceUrl,
    ...(route.note ? { note: route.note } : {}),
  }));
}

export interface ServiceOptions {
  synthetic: boolean;
  now?: Date;
  trackDemand?: boolean;
  capabilities?: ProviderCapabilities;
  appBaseUrl?: string;
}

const DEFAULT_PUBLIC_BASE_URL = "https://travel-vision.vercel.app";

function absolutizeDeepLink(link: string | undefined, appBaseUrl?: string): string | undefined {
  if (!link || !link.startsWith("/")) return link;
  const rawBase = appBaseUrl?.trim() || process.env.APP_BASE_URL?.trim() || DEFAULT_PUBLIC_BASE_URL;
  try {
    const resolved = new URL(link, rawBase);
    return resolved.protocol === "https:" || resolved.protocol === "http:" ? resolved.href : link;
  } catch {
    return new URL(link, DEFAULT_PUBLIC_BASE_URL).href;
  }
}

export async function queryAvailability(
  repo: MonitoringRepository,
  params: V1AvailabilityQuery,
  options: ServiceOptions,
) {
  const now = options.now ?? new Date();
  const origins = params.origins ? expandLocations(params.origins, 20) : undefined;
  const destinations = params.destinations ? expandLocations(params.destinations, 20) : undefined;

  const response = await exploreCached(
    repo,
    options.synthetic,
    {
      ...params,
      origins,
      destinations,
    },
    now,
    options.trackDemand ?? true,
    options.capabilities ?? SYNTHETIC_CAPABILITIES,
  );

  const items: V1AvailabilityOffer[] = response.items.map((item) => ({
    ...item,
    deepLink: absolutizeDeepLink(item.deepLink, options.appBaseUrl),
    transferOptions:
      item.kind === "award" ? transferOptionsForProgram(item.program, item.pricing.miles ?? null) : [],
  }));

  return {
    version: "v1" as const,
    query: {
      ...params,
      expandedOrigins: origins ?? null,
      expandedDestinations: destinations ?? null,
    },
    items,
    fx: response.fx,
    cache: response.cache,
    pagination: response.pagination,
    capabilities: response.capabilities,
    generatedAt: response.generatedAt,
  };
}

export async function queryCalendar(
  repo: MonitoringRepository,
  params: V1CalendarQuery,
  options: ServiceOptions,
) {
  const now = options.now ?? new Date();
  const origins = expandLocations(params.origins, 20);
  const destinations = expandLocations(params.destinations, 20);

  // Bounded pagination over cached snapshots (up to 400 rows) to build a multi-month daily matrix in sub-50ms.
  const collected: FareItem[] = [];
  let cursor: string | undefined;
  let lastMeta: Awaited<ReturnType<typeof exploreCached>> | null = null;
  let truncated = false;

  for (let page = 0; page < 4; page++) {
    const res = await exploreCached(
      repo,
      options.synthetic,
      {
        origins,
        destinations,
        cabin: params.cabin,
        mode: "both",
        programs: params.programs,
        departFrom: params.departFrom,
        departTo: params.departTo,
        directOnly: params.directOnly,
        minSeats: params.minSeats,
        userCpmCostBrl: params.userCpmCostBrl,
        limit: 100,
        cursor,
      },
      now,
      page === 0 ? (options.trackDemand ?? true) : false,
      options.capabilities ?? SYNTHETIC_CAPABILITIES,
    );
    lastMeta = res;
    collected.push(...res.items);
    if (!res.pagination.hasMore || !res.pagination.nextCursor) break;
    if (page === 3) {
      truncated = true;
      break;
    }
    cursor = res.pagination.nextCursor;
  }

  const byDate = new Map<string, V1CalendarDay>();
  for (const item of collected) {
    const current = byDate.get(item.departDate) ?? {
      date: item.departDate,
      lowestMiles: null,
      bestProgram: null,
      bestProgramName: null,
      awardTaxesBrl: null,
      seatsAvailable: null,
      directAward: false,
      awardAvailability: null,
      lowestCashBrl: null,
      directCash: false,
      bestVerdict: null,
      bestDealScore: null,
      cpmAchievedBrl: null,
      transferOptions: [],
    };

    if (item.kind === "award" && item.pricing.miles != null) {
      const betterMiles = current.lowestMiles === null || item.pricing.miles < current.lowestMiles;
      if (betterMiles) {
        current.lowestMiles = item.pricing.miles;
        current.bestProgram = item.program ?? null;
        current.bestProgramName = item.programName ?? null;
        current.awardTaxesBrl = item.pricing.taxesBrl ?? null;
        current.seatsAvailable = item.seatsAvailable ?? null;
        current.directAward = item.stops === 0;
        current.awardAvailability = item.availability;
        current.transferOptions = transferOptionsForProgram(item.program, item.pricing.miles);
      } else if (item.stops === 0) {
        current.directAward = true;
      }
    }

    if (item.kind === "cash" && item.pricing.cashBrl != null) {
      if (current.lowestCashBrl === null || item.pricing.cashBrl < current.lowestCashBrl) {
        current.lowestCashBrl = item.pricing.cashBrl;
        current.directCash = item.stops === 0;
      } else if (item.stops === 0) {
        current.directCash = true;
      }
    }

    if (current.bestDealScore === null || item.dealScore.total > current.bestDealScore) {
      current.bestDealScore = item.dealScore.total;
      current.bestVerdict = item.cpm.verdict;
      current.cpmAchievedBrl = item.cpm.achievedBrl;
    }

    byDate.set(item.departDate, current);
  }

  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  return {
    version: "v1" as const,
    query: {
      ...params,
      expandedOrigins: origins,
      expandedDestinations: destinations,
    },
    days,
    totalDays: days.length,
    truncated,
    fx: lastMeta?.fx ?? {},
    cache: lastMeta?.cache ?? null,
    capabilities: lastMeta?.capabilities ?? options.capabilities ?? SYNTHETIC_CAPABILITIES,
    generatedAt: now.toISOString(),
  };
}

export async function queryRoutes(
  repo: MonitoringRepository,
  params: V1RoutesQuery,
  now = new Date(),
) {
  const origins = params.origins ? expandLocations(params.origins, 20) : undefined;
  const destinations = params.destinations ? expandLocations(params.destinations, 20) : undefined;
  const all: RouteState[] = await repo.routeStates({
    origins,
    destinations,
    cabin: params.cabin,
    region: params.region,
  });

  const sorted = [...all]
    .sort((a, b) => b.priority - a.priority || a.origin.localeCompare(b.origin) || a.destination.localeCompare(b.destination))
    .slice(0, params.limit);

  const summary = {
    totalRoutes: all.length,
    returnedRoutes: sorted.length,
    activeAlertsTotal: all.reduce((acc, r) => acc + r.activeAlerts, 0),
    healthyAwardRoutes: all.filter((r) => r.lastAwardStatus === "OK").length,
    healthyCashRoutes: all.filter((r) => r.lastCashStatus === "OK").length,
    errorRoutes: all.filter((r) => r.lastAwardStatus === "PROVIDER_ERROR" || r.lastCashStatus === "PROVIDER_ERROR").length,
    cabins: [...new Set(all.map((r) => r.cabin))] as Cabin[],
  };

  return {
    version: "v1" as const,
    summary,
    routes: sorted.map((r) => ({
      id: r.id,
      origin: r.origin,
      destination: r.destination,
      cabin: r.cabin,
      region: r.region ?? null,
      priority: r.priority,
      activeAlerts: r.activeAlerts,
      lastCashStatus: r.lastCashStatus,
      lastCashFetchedAt: r.lastCashFetchedAt,
      nextCashRefreshAt: r.nextCashRefreshAt,
      cashProviderId: r.cashProviderId,
      lastAwardStatus: r.lastAwardStatus,
      lastAwardFetchedAt: r.lastAwardFetchedAt,
      nextAwardRefreshAt: r.nextAwardRefreshAt,
      awardProviderId: r.awardProviderId,
      consecutiveFailures: r.consecutiveFailures,
    })),
    generatedAt: now.toISOString(),
  };
}
