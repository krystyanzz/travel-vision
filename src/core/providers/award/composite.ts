import type {
  NormalizedAwardFare,
  ProviderComplianceMeta,
  ProviderFailure,
  ProviderFetchResult,
  ProviderQuery,
} from "../../contracts";
import { assertCompliance, BaseAwardProvider, providerFailure, providerSuccess } from "../base";
import type { ExploreAwardOptions } from "./seatsAero";

export interface CompositeAwardMember extends BaseAwardProvider {
  readonly isUsable?: boolean;
  fetchExploreAwards?: (options: ExploreAwardOptions) => Promise<ProviderFetchResult<NormalizedAwardFare>>;
}

const AVAIL_RANK: Record<NormalizedAwardFare["availability"], number> = {
  confirmed: 4,
  cached: 3,
  historical: 2,
  unconfirmed: 1,
  mock: 0,
};

function dedupeKey(fare: NormalizedAwardFare): string {
  return [
    fare.origin,
    fare.destination,
    fare.departDate,
    fare.cabin,
    fare.program,
    fare.miles,
    fare.stops ?? "?",
  ].join("|");
}

function richnessScore(fare: NormalizedAwardFare): number {
  return (
    AVAIL_RANK[fare.availability] * 100 +
    (fare.seatsAvailable != null ? 10 : 0) +
    (fare.taxes != null ? 5 : 0) +
    (fare.flightNumbers.length > 0 ? 4 : 0) +
    (fare.durationMin != null ? 2 : 0) +
    (fare.operatingCarriers.length > 0 ? 1 : 0)
  );
}

function mergeResults(
  id: string,
  now: Date,
  results: ProviderFetchResult<NormalizedAwardFare>[],
): ProviderFetchResult<NormalizedAwardFare> {
  const deduped = new Map<string, { fare: NormalizedAwardFare; score: number }>();
  let totalCalls = 0;
  let minRemaining: number | undefined;
  let anyError: ProviderFailure | null = null;
  let anyPartial = false;
  let allComplete = results.length > 0;

  for (const res of results) {
    totalCalls += res.apiCallsUsed;
    if (res.status === "PROVIDER_ERROR") {
      if (res.errorCode !== "NOT_CONFIGURED") {
        anyError ??= res;
        allComplete = false;
      }
      continue;
    }
    if (res.rateLimitRemaining !== undefined) {
      minRemaining = minRemaining === undefined ? res.rateLimitRemaining : Math.min(minRemaining, res.rateLimitRemaining);
    }
    if (res.status === "NO_RESULTS") {
      if (!res.complete) allComplete = false;
      continue;
    }
    if (res.partial) {
      anyPartial = true;
      allComplete = false;
    }
    for (const fare of res.fares) {
      const key = dedupeKey(fare);
      const score = richnessScore(fare);
      const current = deduped.get(key);
      if (!current || score > current.score) {
        deduped.set(key, { fare, score });
      }
    }
  }

  const fares = [...deduped.values()].map((entry) => entry.fare);
  if (fares.length > 0) {
    const complete = !anyError && !anyPartial && allComplete;
    return providerSuccess(id, now, fares, totalCalls, complete, minRemaining);
  }
  // Nunca devolve NO_RESULTS se algum provedor ativo falhou — preserva cache válido!
  if (anyError) {
    return { ...anyError, providerId: id, apiCallsUsed: totalCalls };
  }
  return providerSuccess(id, now, [], totalCalls, allComplete, minRemaining);
}

/**
 * Orquestrador híbrido multi-provedor de milhas: combina fontes complementares (ex.: EconoMilha para
 * programas brasileiros + Seats.aero + AwardClaw), aplica degradação parcial e deduplicação determinística.
 */
export class CompositeAwardProvider extends BaseAwardProvider {
  readonly id = "composite_award";
  readonly compliance: ProviderComplianceMeta;

  constructor(
    readonly members: CompositeAwardMember[],
    private readonly now: () => Date = () => new Date(),
  ) {
    super();
    for (const member of members) assertCompliance(member);
    const allLicensed = members.length > 0 && members.every((m) => m.compliance.complianceStatus === "licensed_api");
    this.compliance = {
      accessMethod: "partner_api",
      complianceStatus: allLicensed ? "licensed_api" : "personal_use_only",
      requiresUserCredentials: false,
      termsUrl: members[0]?.compliance.termsUrl ?? "https://seats.aero/terms",
    };
  }

  get isUsable(): boolean {
    return this.members.some((m) => m.isUsable !== false);
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    const active = this.members.filter((m) => m.isUsable !== false);
    if (!active.length) return providerFailure(this.id, this.now(), "NOT_CONFIGURED");
    const results = await Promise.all(active.map((m) => m.fetchFares(query)));
    return mergeResults(this.id, this.now(), results);
  }

  async fetchExploreAwards(options: ExploreAwardOptions): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    const active = this.members.filter((m) => m.isUsable !== false && typeof m.fetchExploreAwards === "function");
    if (!active.length) return providerFailure(this.id, this.now(), "NOT_CONFIGURED");
    const results = await Promise.all(active.map((m) => m.fetchExploreAwards!(options)));
    return mergeResults(this.id, this.now(), results);
  }
}
