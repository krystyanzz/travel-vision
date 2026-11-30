import { describe, expect, it } from "vitest";
import type { NormalizedAwardFare, ProviderComplianceMeta, ProviderFetchResult, ProviderQuery } from "../../contracts";
import { BaseAwardProvider, providerFailure, providerSuccess } from "../base";
import type { ExploreAwardOptions } from "./seatsAero";
import { AwardClawProvider } from "./awardClaw";
import { EconoMilhaProvider } from "./economilha";
import { CompositeAwardProvider } from "./composite";

const NOW = new Date("2026-11-30T12:00:00Z");
const nowFn = () => NOW;

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("AwardClawProvider (OpenAPI 3.1.0)", () => {
  const sampleDrops = {
    drops: [
      {
        id: "drop_gru_lis_j",
        url: "https://www.awardclaw.com/drops/drop_gru_lis_j",
        origin: "GRU",
        destination: "LIS",
        cabin: "Business",
        airlines: "TP",
        round_trip: false,
        best_miles: 70000,
        programs: ["aeroplan"],
        outbound: {
          date_range: "2027-03-10..2027-03-15",
          dates: [
            {
              date: "2027-03-10",
              miles: 70000,
              seats: 2,
              taxes_usd: 54.2,
              program: "aeroplan",
              program_name: "Air Canada Aeroplan",
              airlines: "TP",
              booking_url: "https://www.aircanada.com",
            },
            {
              date: "2027-03-15",
              miles: 75000,
              seats: 1,
              taxes_usd: 54.2,
              program: "united",
              program_name: "United MileagePlus",
              airlines: "TP",
              booking_url: null,
            },
          ],
        },
        return: null,
        detected_at: "2026-11-30T10:00:00Z",
        last_seen_at: "2026-11-30T11:30:00Z",
        score: 88,
      },
    ],
  };

  it("normalizes Business/First drops from GET /api/v1/drops with USD taxes and Bearer auth", async () => {
    let seenAuth = "";
    let seenUrl = "";
    const provider = new AwardClawProvider({
      apiKey: "ac_live_test123",
      environment: "development",
      now: nowFn,
      fetcher: async (input, init) => {
        seenUrl = String(input);
        seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
        return jsonResponse(sampleDrops, 200, { "X-RateLimit-Remaining": "998" });
      },
    });

    const result = await provider.fetchFares({
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-10",
      cabin: "business",
    });

    expect(seenAuth).toBe("Bearer ac_live_test123");
    expect(seenUrl).toContain("https://www.awardclaw.com/api/v1/drops");
    expect(result.status).toBe("OK");
    if (result.status !== "OK") return;
    expect(result.fares).toHaveLength(1);
    expect(result.fares[0]).toMatchObject({
      kind: "award",
      providerId: "awardclaw",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-10",
      cabin: "business",
      program: "aeroplan",
      miles: 70000,
      taxes: { amount: 54.2, currency: "USD" },
      seatsAvailable: 2,
      operatingCarriers: ["TP"],
      availability: "cached",
      isSynthetic: false,
    });
    expect(result.rateLimitRemaining).toBe(998);
  });

  it("returns NO_RESULTS (without calling HTTP) for economy/premium_economy since AwardClaw only covers Business/First", async () => {
    let called = false;
    const provider = new AwardClawProvider({
      apiKey: "ac_live_test123",
      environment: "development",
      now: nowFn,
      fetcher: async () => {
        called = true;
        return jsonResponse({ drops: [] });
      },
    });
    const res = await provider.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "economy" });
    expect(called).toBe(false);
    expect(res.status).toBe("NO_RESULTS");
    if (res.status === "NO_RESULTS") expect(res.complete).toBe(false);
  });

  it("separates NO_RESULTS from PROVIDER_ERROR (401, 429 Retry-After, 500, SCHEMA_MISMATCH, POLICY_BLOCKED)", async () => {
    const empty = new AwardClawProvider({
      apiKey: "ac_live_test",
      environment: "development",
      now: nowFn,
      fetcher: async () => jsonResponse({ drops: [] }),
    });
    expect((await empty.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" })).status)
      .toBe("NO_RESULTS");

    const authErr = new AwardClawProvider({
      apiKey: "ac_live_bad",
      environment: "development",
      now: nowFn,
      fetcher: async () => jsonResponse({ error: "invalid" }, 401),
    });
    const r401 = await authErr.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" });
    expect(r401).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "AUTH_FAILED", retryable: false });

    const rateErr = new AwardClawProvider({
      apiKey: "ac_live_test",
      environment: "development",
      now: nowFn,
      fetcher: async () => jsonResponse({ error: "slow" }, 429, { "Retry-After": "120" }),
    });
    const r429 = await rateErr.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" });
    expect(r429).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "RATE_LIMITED", retryAfterSec: 120 });

    const badSchema = new AwardClawProvider({
      apiKey: "ac_live_test",
      environment: "development",
      now: nowFn,
      fetcher: async () => jsonResponse({ unexpected: true }),
    });
    expect(await badSchema.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "SCHEMA_MISMATCH" });

    const prodBlocked = new AwardClawProvider({
      apiKey: "ac_live_test",
      environment: "production",
      productionApproved: false,
      now: nowFn,
    });
    expect(prodBlocked.isUsable).toBe(false);
    expect(await prodBlocked.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "POLICY_BLOCKED" });
  });
});

describe("EconoMilhaProvider (Brazilian programs adapter)", () => {
  it("normalizes Smiles, LATAM Pass, and Azul fares with BRL taxes and flight metadata", async () => {
    const provider = new EconoMilhaProvider({
      apiKey: "em_key_123",
      baseUrl: "https://api.economilha.com/v1",
      now: nowFn,
      fetcher: async () =>
        jsonResponse({
          route: "GRU-LIS",
          date: "2027-03-12",
          results: [
            {
              program: "smiles",
              miles: 68400,
              taxes: 412.3,
              taxesCurrency: "BRL",
              stops: 0,
              cabin: "economy",
              airline: "TP",
              flightNumbers: ["TP88"],
              durationMin: 575,
              seatsAvailable: 3,
              availability: "confirmed",
            },
            {
              program: "latam",
              miles: 81500,
              taxes: 455.1,
              stops: 1,
              cabin: "economy",
              airline: "LA",
            },
          ],
        }),
    });

    const result = await provider.fetchFares({
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-12",
      cabin: "economy",
    });

    expect(result.status).toBe("OK");
    if (result.status !== "OK") return;
    expect(result.fares).toHaveLength(2);
    expect(result.fares[0]).toMatchObject({
      providerId: "economilha",
      program: "smiles",
      miles: 68400,
      taxes: { amount: 412.3, currency: "BRL" },
      stops: 0,
      seatsAvailable: 3,
      availability: "confirmed",
      isSynthetic: false,
    });
    expect(result.fares[1]).toMatchObject({
      program: "latam_pass",
      miles: 81500,
      taxes: { amount: 455.1, currency: "BRL" },
    });
  });

  it("returns NOT_CONFIGURED without apiKey or baseUrl and blocks non-HTTPS baseUrl", async () => {
    const unconfigured = new EconoMilhaProvider({ apiKey: "em_key", now: nowFn });
    expect(unconfigured.isUsable).toBe(false);
    expect(await unconfigured.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-12", cabin: "economy" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "NOT_CONFIGURED" });

    const insecure = new EconoMilhaProvider({ apiKey: "em_key", baseUrl: "http://api.economilha.com/v1", now: nowFn });
    expect(insecure.isUsable).toBe(false);
    expect(await insecure.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-12", cabin: "economy" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "POLICY_BLOCKED" });
  });
});

class StubAwardProvider extends BaseAwardProvider {
  readonly compliance: ProviderComplianceMeta = {
    accessMethod: "partner_api",
    complianceStatus: "licensed_api",
    requiresUserCredentials: false,
    termsUrl: "https://example.com/terms",
  };
  constructor(
    readonly id: string,
    private readonly onFetch: (q: ProviderQuery) => Promise<ProviderFetchResult<NormalizedAwardFare>>,
    private readonly onExplore?: (o: ExploreAwardOptions) => Promise<ProviderFetchResult<NormalizedAwardFare>>,
  ) {
    super();
  }
  fetchFares(q: ProviderQuery) { return this.onFetch(q); }
  fetchExploreAwards(o: ExploreAwardOptions) {
    return this.onExplore ? this.onExplore(o) : Promise.resolve(providerSuccess(this.id, NOW, [], 0, false));
  }
}

function sampleFare(overrides: Partial<NormalizedAwardFare>): NormalizedAwardFare {
  return {
    kind: "award",
    providerId: "seats_aero",
    sourceKey: "k1",
    origin: "GRU",
    destination: "LIS",
    departDate: "2027-03-12",
    cabin: "business",
    program: "smiles",
    miles: 92000,
    taxes: { amount: 410, currency: "BRL" },
    operatingCarriers: ["TP"],
    flightNumbers: [],
    stops: 0,
    availability: "cached",
    isSynthetic: false,
    observedAt: NOW.toISOString(),
    ...overrides,
  };
}

describe("CompositeAwardProvider (multi-provider routing, dedupe, partial degradation)", () => {
  it("merges fares across providers and deduplicates identical itineraries keeping the richer record", async () => {
    const em = new StubAwardProvider("economilha", async () =>
      providerSuccess("economilha", NOW, [
        sampleFare({ providerId: "economilha", sourceKey: "em:1", program: "smiles", miles: 92000, seatsAvailable: 4, availability: "confirmed" }),
        sampleFare({ providerId: "economilha", sourceKey: "em:2", program: "latam_pass", miles: 110000 }),
      ], 1, true),
    );
    const seats = new StubAwardProvider("seats_aero", async () =>
      providerSuccess("seats_aero", NOW, [
        sampleFare({ providerId: "seats_aero", sourceKey: "sa:1", program: "smiles", miles: 92000, availability: "cached" }),
        sampleFare({ providerId: "seats_aero", sourceKey: "sa:2", program: "aeroplan", miles: 70000 }),
      ], 1, true),
    );

    const composite = new CompositeAwardProvider([em, seats], nowFn);
    const res = await composite.fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-12", cabin: "business" });
    expect(res.status).toBe("OK");
    if (res.status !== "OK") return;
    expect(res.fares).toHaveLength(3);
    const smiles = res.fares.find(f => f.program === "smiles");
    expect(smiles?.providerId).toBe("economilha");
    expect(smiles?.seatsAvailable).toBe(4);
    expect(res.fares.map(f => f.program).sort()).toEqual(["aeroplan", "latam_pass", "smiles"]);
    expect(res.apiCallsUsed).toBe(2);
    expect(res.partial).toBe(false);
  });

  it("degrades partially when one provider fails and another succeeds, and never returns NO_RESULTS if any errored", async () => {
    const failing = new StubAwardProvider("economilha", async () => providerFailure("economilha", NOW, "UPSTREAM_5XX", 1));
    const working = new StubAwardProvider("seats_aero", async () =>
      providerSuccess("seats_aero", NOW, [sampleFare({ program: "aeroplan", miles: 70000 })], 1, true),
    );
    const empty = new StubAwardProvider("awardclaw", async () => providerSuccess("awardclaw", NOW, [], 1, true));

    const partialOk = await new CompositeAwardProvider([failing, working], nowFn)
      .fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-12", cabin: "business" });
    expect(partialOk.status).toBe("OK");
    if (partialOk.status === "OK") {
      expect(partialOk.partial).toBe(true);
      expect(partialOk.fares).toHaveLength(1);
    }

    // Failing + NO_RESULTS -> PROVIDER_ERROR (never wipes valid cache!)
    const safeErr = await new CompositeAwardProvider([failing, empty], nowFn)
      .fetchFares({ origin: "GRU", destination: "LIS", departDate: "2027-03-12", cabin: "business" });
    expect(safeErr.status).toBe("PROVIDER_ERROR");
  });
});
