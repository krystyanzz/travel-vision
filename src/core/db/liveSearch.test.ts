import { describe, expect, it, vi } from "vitest";
import type { NormalizedAwardFare, NormalizedCashFare, ProviderFetchResult, ProviderQuery } from "../contracts";
import { providerFailure, providerSuccess } from "../providers/base";
import { LiveSearchCoordinator } from "./liveSearch";
import { MemoryMonitoringRepository } from "./memoryRepo";

let time = Date.parse("2027-01-10T12:00:00Z");
const now = () => new Date(time);
const iso = () => now().toISOString();

function awardFare(overrides: Partial<NormalizedAwardFare> = {}): NormalizedAwardFare {
  return { kind: "award", providerId: "seats_aero", sourceKey: "a1:J", origin: "GRU", destination: "MAD",
    departDate: "2027-02-14", cabin: "business", program: "avios", miles: 42500,
    taxes: { amount: 480, currency: "BRL" }, operatingCarriers: ["IB"], flightNumbers: [], stops: 0,
    seatsAvailable: 2, availability: "cached", isSynthetic: false, observedAt: iso(), ...overrides };
}
function cashFare(overrides: Partial<NormalizedCashFare> = {}): NormalizedCashFare {
  return { kind: "cash", providerId: "google_flights_serpapi", sourceKey: "c1", origin: "GRU", destination: "MAD",
    departDate: "2027-02-14", cabin: "business", price: { amount: 9840, currency: "BRL" }, operatingCarriers: ["IB"],
    flightNumbers: ["IB6824"], stops: 0, availability: "unconfirmed", isSynthetic: false, observedAt: iso(), ...overrides };
}

function setup() {
  time = Date.parse("2027-01-10T12:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const award = { id: "seats_aero", fetchExploreAwards: vi.fn(async (): Promise<ProviderFetchResult<NormalizedAwardFare>> =>
    providerSuccess("seats_aero", now(), [awardFare(), awardFare({ sourceKey: "a2:F", cabin: "first", miles: 85000, seatsAvailable: undefined })], 1)) };
  const premiumCash = { id: "google_flights_serpapi", fetchFares: vi.fn(async (query: ProviderQuery): Promise<ProviderFetchResult<NormalizedCashFare>> =>
    query.departDate === "2027-02-14" || query.departDate === "2027-01-31"
      ? providerSuccess("google_flights_serpapi", now(), [cashFare({ origin: query.origin, destination: query.destination, departDate: query.departDate, sourceKey: query.departDate })], 1)
      : providerSuccess("google_flights_serpapi", now(), [], 1)) };
  const economyCash = { id: "travelpayouts", fetchExploreFares: vi.fn(async (origin: string, destination?: string) =>
    providerSuccess("travelpayouts", now(), [cashFare({ providerId: "travelpayouts", cabin: "economy", origin,
      destination: destination ?? "LIS", price: { amount: 1946, currency: "BRL" }, sourceKey: "tp-" + origin })], 1)) };
  return { repo, award, premiumCash, economyCash };
}
const query = { mode: "both", limit: 50, synthetic: false, today: "2027-01-10" } as const;

describe("LiveSearchCoordinator (miles-first hybrid on-demand)", () => {
  it("fetches live awards for every cabin and pairs them with premium cash from the same route and date", async () => {
    const { repo, award, premiumCash, economyCash } = setup();
    const live = new LiveSearchCoordinator({ repo, award, premiumCash, economyCash, now });
    await live.search(["GRU"], ["MAD"], { cabin: "business", departFrom: "2027-02-14", departTo: "2027-02-20" });
    expect(award.fetchExploreAwards).toHaveBeenCalledWith(expect.objectContaining({ origin: "GRU", destination: ["MAD"],
      cabin: "business", departFrom: "2027-02-14", departTo: "2027-02-20" }));
    expect(premiumCash.fetchFares).toHaveBeenCalledWith(expect.objectContaining({ origin: "GRU", destination: "MAD",
      cabin: "business", departDate: "2027-02-14" }));
    expect(economyCash.fetchExploreFares).not.toHaveBeenCalled();
    const rows = await repo.listSnapshots({ ...query, cabin: "business" });
    const business = rows.find(row => row.fare.kind === "award");
    expect(business?.fare).toMatchObject({ program: "avios", miles: 42500, seatsAvailable: 2 });
    expect(business?.comparison?.price.amount).toBe(9840);
    expect(business?.scoring.pricing.cashReferenceBrl).toBe(9840);
    expect(rows.some(row => row.fare.kind === "cash" && row.fare.cabin === "business")).toBe(true);
    expect((await repo.listSnapshots({ ...query, cabin: "first" }))[0].fare).toMatchObject({ kind: "award", miles: 85000 });
    const [state] = await repo.routeStates({ origins: ["GRU"], destinations: ["MAD"], cabin: "business" });
    expect(state).toMatchObject({ lastAwardStatus: "OK", awardProviderId: "seats_aero", lastCashStatus: "OK",
      cashProviderId: "google_flights_serpapi" });
  });

  it("respects the per-key cooldown and the premium cash cache to protect daily quotas", async () => {
    const { repo, award, premiumCash } = setup();
    const live = new LiveSearchCoordinator({ repo, award, premiumCash, now });
    await live.search(["GRU"], ["MAD"], { cabin: "business" });
    const premiumCalls = premiumCash.fetchFares.mock.calls.length;
    expect(premiumCalls).toBeGreaterThan(0);
    expect(premiumCalls).toBeLessThanOrEqual(4);
    time += 10 * 60_000;
    await live.search(["GRU"], ["MAD"], { cabin: "business" });
    expect(award.fetchExploreAwards).toHaveBeenCalledTimes(1);
    time += 6 * 60_000;
    await live.search(["GRU"], ["MAD"], { cabin: "business" });
    expect(award.fetchExploreAwards).toHaveBeenCalledTimes(2);
    expect(premiumCash.fetchFares).toHaveBeenCalledTimes(premiumCalls);
  });

  it("never queries premium cash for economy or without a concrete destination, and skips awards in cash mode", async () => {
    const { repo, award, premiumCash, economyCash } = setup();
    const live = new LiveSearchCoordinator({ repo, award, premiumCash, economyCash, now });
    await live.search(["CWB"], undefined, { mode: "cash" });
    expect(award.fetchExploreAwards).not.toHaveBeenCalled();
    expect(premiumCash.fetchFares).not.toHaveBeenCalled();
    expect(economyCash.fetchExploreFares).toHaveBeenCalledWith("CWB", undefined, 25, 2);
    await live.search(["POA"], undefined, { cabin: "first", mode: "both" });
    expect(premiumCash.fetchFares).not.toHaveBeenCalled();
    expect(award.fetchExploreAwards).toHaveBeenCalledTimes(1);
    expect((await repo.listSnapshots({ ...query, cabin: "economy", origins: ["CWB"] }))[0].fare).toMatchObject({
      providerId: "travelpayouts", price: { amount: 1946 } });
  });

  it("preserves valid cache on PROVIDER_ERROR and records NO_RESULTS without failures", async () => {
    const { repo, award, premiumCash } = setup();
    const live = new LiveSearchCoordinator({ repo, award, premiumCash, now });
    await live.search(["GRU"], ["MAD"], { cabin: "business" });
    const before = await repo.listSnapshots({ ...query, cabin: "business", mode: "award" });
    expect(before).toHaveLength(1);
    award.fetchExploreAwards.mockResolvedValueOnce(providerFailure("seats_aero", now(), "UPSTREAM_5XX", 1));
    time += 16 * 60_000;
    await live.search(["GRU"], ["MAD"], { cabin: "business" });
    expect(await repo.listSnapshots({ ...query, cabin: "business", mode: "award" })).toHaveLength(1);
    const [errored] = await repo.routeStates({ origins: ["GRU"], destinations: ["MAD"], cabin: "business" });
    expect(errored).toMatchObject({ lastAwardStatus: "PROVIDER_ERROR", awardFailures: 1 });
    award.fetchExploreAwards.mockResolvedValueOnce(providerSuccess("seats_aero", now(), [], 1));
    time += 16 * 60_000;
    await live.search(["GRU"], ["LIS"], { cabin: "business" });
    const [empty] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "business" });
    expect(empty).toMatchObject({ lastAwardStatus: "NO_RESULTS", awardFailures: 0 });
  });

  it("marks only routes with fares as OK, uses NO_RESULTS only when complete, and preserves state on partial pages", async () => {
    const { repo, award } = setup();
    const live = new LiveSearchCoordinator({ repo, award, now });
    // Página completa com tarifa apenas para MAD: LIS deve receber NO_RESULTS (nunca OK).
    award.fetchExploreAwards.mockResolvedValueOnce(providerSuccess("seats_aero", now(), [awardFare({ destination: "MAD" })], 1, true));
    await live.search(["GRU"], ["MAD", "LIS"], { cabin: "business" });
    const [mad] = await repo.routeStates({ origins: ["GRU"], destinations: ["MAD"], cabin: "business" });
    const [lis] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "business" });
    expect(mad.lastAwardStatus).toBe("OK");
    expect(lis.lastAwardStatus).toBe("NO_RESULTS");

    // Página parcial (hasMore=true/omitido) com tarifa apenas para LIS não deve sobrescrever o OK prévio de MAD.
    time += 16 * 60_000;
    award.fetchExploreAwards.mockResolvedValueOnce(providerSuccess("seats_aero", now(), [awardFare({ sourceKey: "lis:J", destination: "LIS" })], 1, false));
    await live.search(["GRU"], ["LIS", "MAD"], { cabin: "business" });
    const [madAfter] = await repo.routeStates({ origins: ["GRU"], destinations: ["MAD"], cabin: "business" });
    const [lisAfter] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "business" });
    expect(madAfter.lastAwardStatus).toBe("OK");
    expect(lisAfter.lastAwardStatus).toBe("OK");
  });

  it("records economy PROVIDER_ERROR without wiping valid cache and deduplicates concurrent coordinators via route claim", async () => {
    const { repo, economyCash } = setup();
    const first = new LiveSearchCoordinator({ repo, economyCash, now });
    const second = new LiveSearchCoordinator({ repo, economyCash, now });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    economyCash.fetchExploreFares.mockImplementationOnce(async () => {
      await gate;
      return providerSuccess("travelpayouts", now(), [cashFare({ providerId: "travelpayouts", cabin: "economy", origin: "GRU", destination: "LIS", price: { amount: 1946, currency: "BRL" }, sourceKey: "tp-1" })], 1);
    });
    const run1 = first.search(["GRU"], ["LIS"], { cabin: "economy", mode: "cash" });
    await Promise.resolve();
    const run2 = second.search(["GRU"], ["LIS"], { cabin: "economy", mode: "cash" });
    release();
    await Promise.all([run1, run2]);
    // Apenas um coordenador executa o HTTP enquanto a rota está travada.
    expect(economyCash.fetchExploreFares).toHaveBeenCalledTimes(1);

    time += 16 * 60_000;
    economyCash.fetchExploreFares.mockResolvedValueOnce(providerFailure("travelpayouts", now(), "UPSTREAM_5XX", 1));
    await first.search(["GRU"], ["LIS"], { cabin: "economy", mode: "cash" });
    expect(await repo.listSnapshots({ ...query, cabin: "economy", origins: ["GRU"], destinations: ["LIS"] })).toHaveLength(1);
    const [state] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "economy" });
    expect(state).toMatchObject({ lastCashStatus: "PROVIDER_ERROR", cashFailures: 1 });
  });

  it("does nothing when no live source is configured", async () => {
    const repo = new MemoryMonitoringRepository();
    const report = await new LiveSearchCoordinator({ repo, now }).search(["GRU"], ["MAD"], { cabin: "business" });
    expect(report).toEqual({ awardCalls: 0, premiumCashCalls: 0, economyCashCalls: 0, snapshots: 0 });
    expect(await repo.routeStates({})).toEqual([]);
  });

  it("generates the exact same offer_fingerprint as MonitoringWorker so identical fares never duplicate (E6)", async () => {
    const { BaseCashProvider } = await import("../providers/base");
    const { MockFlightProvider } = await import("../providers/mock/mockFlightProvider");
    const { MonitoringWorker } = await import("../scheduler/worker");

    let t = Date.parse("2027-01-10T12:00:00Z");
    const clock = () => new Date(t);
    const repo = new MemoryMonitoringRepository();
    const fare = cashFare({
      providerId: "travelpayouts",
      cabin: "economy",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-01-15",
      price: { amount: 2100, currency: "BRL" },
      sourceKey: "tp-shared-1",
      observedAt: clock().toISOString(),
    });

    const live = new LiveSearchCoordinator({
      repo,
      economyCash: {
        id: "travelpayouts",
        fetchExploreFares: async () => providerSuccess("travelpayouts", clock(), [fare], 1),
      },
      now: clock,
    });
    await live.search(["GRU"], ["LIS"], { cabin: "economy", mode: "cash" });

    // Advance past cash refresh cooldown so MonitoringWorker actually collects the exact same fare
    t += 7 * 3_600_000;
    const mock = new MockFlightProvider({}, clock);
    const workerCash = new class extends BaseCashProvider {
      readonly id = "travelpayouts";
      readonly compliance = mock.cash.compliance;
      async fetchFares() { return providerSuccess(this.id, clock(), [fare], 1); }
    }();
    const [route] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "economy" });
    const count = await new MonitoringWorker(repo, { cash: workerCash, award: mock.award }, { now: clock, horizonDays: 1 }).runOnce();
    expect(count).toBeGreaterThan(0);

    const cashSnapshots = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
    expect(cashSnapshots).toHaveLength(1);
  });

  it("shares the 6h premium cooldown across separate coordinator instances via lockStore to protect SerpAPI quota (E5)", async () => {
    const { MemorySharedSearchCache } = await import("./searchCache");
    let t = Date.parse("2027-01-10T12:00:00Z");
    const clock = () => new Date(t);
    const repo = new MemoryMonitoringRepository();
    const lockStore = new MemorySharedSearchCache();
    const premiumCash = {
      id: "google_flights_serpapi",
      fetchFares: vi.fn(async (q: ProviderQuery): Promise<ProviderFetchResult<NormalizedCashFare>> =>
        providerSuccess("google_flights_serpapi", clock(), [cashFare({ departDate: q.departDate, sourceKey: q.departDate })], 1)),
    };

    const instanceA = new LiveSearchCoordinator({ repo, premiumCash, lockStore, now: clock });
    const instanceB = new LiveSearchCoordinator({ repo, premiumCash, lockStore, now: clock });

    await instanceA.search(["GRU"], ["MAD"], { cabin: "business", mode: "cash", departFrom: "2027-02-14", departTo: "2027-02-14" });
    expect(premiumCash.fetchFares).toHaveBeenCalledTimes(1);

    // Instance B (cold serverless lambda 2h later) must respect the persisted 6h cooldown
    t += 2 * 3_600_000;
    await instanceB.search(["GRU"], ["MAD"], { cabin: "business", mode: "cash", departFrom: "2027-02-14", departTo: "2027-02-14" });
    expect(premiumCash.fetchFares).toHaveBeenCalledTimes(1);

    // After 6h cooldown expires, Instance B may fetch again
    t += 4 * 3_600_000 + 1000;
    await instanceB.search(["GRU"], ["MAD"], { cabin: "business", mode: "cash", departFrom: "2027-02-14", departTo: "2027-02-14" });
    expect(premiumCash.fetchFares).toHaveBeenCalledTimes(2);
  });
});
