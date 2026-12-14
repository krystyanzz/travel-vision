import { expect, it, vi } from "vitest";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { MockFlightProvider } from "../providers/mock/mockFlightProvider";
import { MonitoringWorker } from "./worker";
import { refreshDelay, refreshPolicy } from "./ttl";
import { BaseCashProvider, providerSuccess } from "../providers/base";

it("applies hot, medium and long TTLs with capped backoff", () => {
  expect(refreshPolicy(12, 0)).toMatchObject({ tier: 1 });
  expect(refreshPolicy(12, 1)).toMatchObject({ award: 900, cash: 900, tier: 0 });
  expect(refreshPolicy(75, 2)).toMatchObject({ award: 1800, cash: 3600, tier: 1 });
  expect(refreshPolicy(181, 0)).toMatchObject({ award: 43200, cash: 86400, tier: 3 });
  expect(refreshDelay(900, "PROVIDER_ERROR", 9)).toBe(7200);
  expect(refreshDelay(900, "PROVIDER_ERROR", 9, 8000)).toBe(8000);
  expect(refreshDelay(900, "NO_RESULTS", 0)).toBe(3600);
});

it("invalidates only cash for a complete empty response and updates the award comparison", async () => {
  let time = Date.parse("2026-11-25T00:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now());
  const options = { now, horizonDays: 1 };
  await new MonitoringWorker(repo, mock, options).runOnce();
  let complete = false;
  const cash = new class extends BaseCashProvider {
    readonly id = mock.cash.id;
    readonly compliance = mock.cash.compliance;
    async fetchFares() { return providerSuccess<never>(this.id, now(), [], 0, complete); }
  }();
  const worker = new MonitoringWorker(repo, { cash, award: mock.award }, options);
  time += 61 * 60_000;
  await worker.runOnce();
  expect((await repo.routeSnapshots(route.id)).some(row => row.fare.kind === "cash")).toBe(true);
  complete = true;
  time += 61 * 60_000;
  const [claim] = await repo.claim(1, "award-only", now());
  await repo.finish(claim, { snapshots: [], invalidate: [], updates: { award: {
    providerId: mock.award.id, status: "OK", nextDate: null, fetchedAt: now().toISOString(),
    nextRefreshAt: new Date(time + 900_000).toISOString(), consecutiveFailures: 0,
  } } }, now());
  await worker.runOnce();
  const remaining = await repo.routeSnapshots(route.id);
  expect(remaining.map(row => row.fare.kind)).toEqual(Array(5).fill("award"));
  expect(remaining.every(row => row.scoring.cpm.verdict === "HOLD")).toBe(true);
  expect((await repo.routeStates({}))[0]).toMatchObject({ lastCashStatus: "NO_RESULTS", consecutiveFailures: 0 });
});

it("fences abandoned claims and preserves the last good cache during failure", async () => {
  let time = Date.parse("2026-11-25T00:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  const providers = new MockFlightProvider({}, now);
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now());
  const [first] = await repo.claim(1, "first", now());
  time += 11 * 60_000;
  const worker = new MonitoringWorker(repo, providers, { now, horizonDays: 1 });
  await worker.runOnce();
  expect(await repo.finish(first, { snapshots: [], updates: {}, invalidate: [] }, now())).toBeNull();
  const before = await repo.routeSnapshots(route.id);
  expect(before.length).toBeGreaterThan(0);
  time += 61 * 60_000;
  const blocked = new MockFlightProvider({ NODE_ENV: "production" }, now);
  await new MonitoringWorker(repo, blocked, { now, horizonDays: 1 }).runOnce();
  expect(await repo.routeSnapshots(route.id)).toEqual(before);
  expect((await repo.routeStates({}))[0]).toMatchObject({ lastAwardStatus: "PROVIDER_ERROR", consecutiveFailures: 1 });
});

it.each(["QUOTA_EXCEEDED", "RATE_LIMITED"] as const)("preserves the failure counter on %s", async errorCode => {
  const now = () => new Date("2026-11-25T00:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const { providerFailure } = await import("../providers/base");
  await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now());
  const cash = new class extends BaseCashProvider {
    readonly id = mock.cash.id;
    readonly compliance = mock.cash.compliance;
    async fetchFares() { return providerFailure(this.id, now(), errorCode); }
  }();
  await new MonitoringWorker(repo, { cash, award: mock.award }, { now, horizonDays: 1 }).runOnce();
  expect((await repo.routeStates({}))[0]).toMatchObject({ lastCashStatus: "PROVIDER_ERROR", cashFailures: 0 });
});

it("releases the claim on unexpected repository errors and fences expired claims", async () => {
  let time = Date.parse("2026-11-25T00:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now());
  const [expired] = await repo.claim(1, "expired", now());
  time += 600_000;
  expect(await repo.finish(expired, { snapshots: [], updates: {}, invalidate: [] }, now())).toBeNull();
  vi.spyOn(repo, "history").mockRejectedValueOnce(new Error("Storage unavailable"));
  const mock = new MockFlightProvider({}, now);
  const worker = new MonitoringWorker(repo, mock, { now, horizonDays: 1 });
  await expect(worker.runOnce()).rejects.toThrow("Storage unavailable");
  const [route] = await repo.routeStates({});
  expect(route).toMatchObject({ lastCashStatus: "PROVIDER_ERROR", lastAwardStatus: "PROVIDER_ERROR" });
  time = Date.parse(route.nextCashRefreshAt);
  expect(await repo.claim(1, "retry", now())).toHaveLength(1);
});

it("keeps live snapshots valid for the collection cycle", async () => {
  const now = () => new Date("2026-11-25T00:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now());
  const cash = new class extends BaseCashProvider {
    readonly id = mock.cash.id;
    readonly compliance = mock.cash.compliance;
    async fetchFares(query: Parameters<BaseCashProvider["fetchFares"]>[0]) {
      const result = await mock.cash.fetchFares(query);
      return result.status === "OK" ? { ...result, fares: result.fares.map(fare => ({
        ...fare, isSynthetic: false, availability: "confirmed" as const,
      })) } : result;
    }
  }();
  await new MonitoringWorker(repo, { cash, award: mock.award }, { now, horizonDays: 9, datesPerRun: 2, dateStepDays: 2 }).runOnce();
  const rows = (await repo.routeSnapshots(route.id)).filter(row => row.fare.kind === "cash");
  expect(rows).toHaveLength(2);
  // Nove dias, duas datas por execução. O passo alterna as colunas sem pular dias.
  expect(rows.every(row => row.expiresAt === "2026-11-25T05:00:00.000Z")).toBe(true);
});

it("skips unconfigured award provider cleanly without PROVIDER_ERROR and defers nextAwardRefreshAt by 24h", async () => {
  const now = () => new Date("2026-12-07T12:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const { BaseAwardProvider, providerFailure } = await import("../providers/base");
  const unconfiguredAward = new class extends BaseAwardProvider {
    readonly id = "award_unconfigured";
    readonly compliance = mock.award.compliance;
    async fetchFares() { return providerFailure(this.id, now(), "NOT_CONFIGURED"); }
  }();
  await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], now());
  await new MonitoringWorker(repo, { cash: mock.cash, award: unconfiguredAward }, { now, horizonDays: 1 }).runOnce();
  const [route] = await repo.routeStates({});
  expect(route.lastAwardStatus).toBe("NO_RESULTS");
  expect(route.awardFailures).toBe(0);
  expect(route.consecutiveFailures).toBe(0);
  expect(route.lastAwardFetchedAt).toBe("2026-12-07T12:00:00.000Z");
  expect(Date.parse(route.nextAwardRefreshAt)).toBe(Date.parse("2026-12-08T12:00:00Z"));
});

it("uses monthly batch collection when cash provider supports fetchMonthFares and deactivates superseded offers only on success", async () => {
  let time = Date.parse("2026-12-07T12:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const { providerFailure } = await import("../providers/base");
  let round = 1;
  let failMonth = false;
  const monthCalls: string[] = [];
  const monthlyCash = new class extends BaseCashProvider {
    readonly id = "travelpayouts";
    readonly compliance = mock.cash.compliance;
    async fetchFares(): Promise<never> { throw new Error("should use fetchMonthFares for economy monthly batch"); }
    async fetchMonthFares(origin: string, destination: string, month: string) {
      monthCalls.push(`${origin}-${destination}:${month}`);
      if (failMonth) return providerFailure(this.id, now(), "NETWORK_ERROR");
      const day = month === "2026-12" ? "2026-12-20" : "2027-01-15";
      return providerSuccess(this.id, now(), [{
        kind: "cash" as const,
        providerId: this.id,
        origin,
        destination,
        departDate: day,
        cabin: "economy" as const,
        operatingCarriers: ["LA"],
        flightNumbers: [round === 1 ? "LA100" : "LA200"],
        stops: 0,
        durationMin: 90,
        price: { amount: round === 1 ? 150 : 220, currency: "BRL" },
        availability: "cached" as const,
        isSynthetic: false,
        observedAt: now().toISOString(),
        sourceKey: `tp-${month}-r${round}`,
      }], 1, true);
    }
  }();
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "CNF", cabin: "economy" }], now());
  const worker = new MonitoringWorker(repo, { cash: monthlyCash, award: mock.award }, { now, monthsPerRun: 2 });
  await worker.runOnce();
  expect(monthCalls).toEqual(["GRU-CNF:2026-12", "GRU-CNF:2027-01"]);
  const firstSnapshots = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
  expect(firstSnapshots.map(s => s.fare.sourceKey).sort()).toEqual(["tp-2026-12-r1", "tp-2027-01-r1"]);

  // Round 2: new sourceKeys replace old ones so stale offers from round 1 do not stick around
  round = 2;
  time += 5 * 3600_000;
  await worker.runOnce();
  const secondSnapshots = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
  expect(secondSnapshots.map(s => s.fare.sourceKey).sort()).toEqual(["tp-2026-12-r2", "tp-2027-01-r2"]);

  // Round 3: provider failure preserves round 2 snapshots (Cache-First)
  failMonth = true;
  time += 5 * 3600_000;
  await worker.runOnce();
  const thirdSnapshots = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
  expect(thirdSnapshots.map(s => s.fare.sourceKey).sort()).toEqual(["tp-2026-12-r2", "tp-2027-01-r2"]);
});

it("preserves existing monthly offers when fetchMonthFares returns a partial page or incomplete NO_RESULTS (E2)", async () => {
  let time = Date.parse("2026-12-07T12:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const { providerFailure } = await import("../providers/base");
  let phase: "initial" | "partial_plus_error" | "incomplete_empty" = "initial";

  const monthlyCash = new class extends BaseCashProvider {
    readonly id = "travelpayouts";
    readonly compliance = mock.cash.compliance;
    async fetchFares(): Promise<never> { throw new Error("should use fetchMonthFares"); }
    async fetchMonthFares(origin: string, destination: string, month: string) {
      if (phase === "initial") {
        const day = month === "2026-12" ? "2026-12-20" : "2027-01-15";
        return providerSuccess(this.id, now(), [{
          kind: "cash" as const,
          providerId: this.id,
          origin,
          destination,
          departDate: day,
          cabin: "economy" as const,
          operatingCarriers: ["LA"],
          flightNumbers: ["LA100"],
          stops: 0,
          durationMin: 90,
          price: { amount: 450, currency: "BRL" },
          availability: "unconfirmed" as const,
          isSynthetic: false,
          observedAt: now().toISOString(),
          sourceKey: `tp-${month}-old`,
        }], 1, true);
      }
      if (phase === "partial_plus_error") {
        if (month === "2027-01") return providerFailure(this.id, now(), "NETWORK_ERROR");
        return providerSuccess(this.id, now(), [{
          kind: "cash" as const,
          providerId: this.id,
          origin,
          destination,
          departDate: "2026-12-22",
          cabin: "economy" as const,
          operatingCarriers: ["G3"],
          flightNumbers: ["G3200"],
          stops: 0,
          durationMin: 95,
          price: { amount: 390, currency: "BRL" },
          availability: "unconfirmed" as const,
          isSynthetic: false,
          observedAt: now().toISOString(),
          sourceKey: "tp-2026-12-top30",
        }], 1, false);
      }
      return providerSuccess<never>(this.id, now(), [], 1, false);
    }
  }();

  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "CNF", cabin: "economy" }], now());
  const worker = new MonitoringWorker(repo, { cash: monthlyCash, award: mock.award }, { now, monthsPerRun: 2 });
  await worker.runOnce();
  expect((await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash").map(s => s.fare.sourceKey).sort())
    .toEqual(["tp-2026-12-old", "tp-2027-01-old"]);

  // Phase 2: Dec returns partial=true (capped at 30) and Jan errors -> old Dec offer is preserved, new Dec offer is added, status stays OK
  phase = "partial_plus_error";
  time += 5 * 3600_000;
  await worker.runOnce();
  const afterPartial = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
  expect(afterPartial.map(s => s.fare.sourceKey).sort()).toEqual([
    "tp-2026-12-old",
    "tp-2026-12-top30",
    "tp-2027-01-old",
  ]);
  expect((await repo.routeStates({}))[0].lastCashStatus).toBe("OK");

  // Phase 3: incomplete NO_RESULTS (complete=false) also preserves cached offers
  phase = "incomplete_empty";
  time += 5 * 3600_000;
  await worker.runOnce();
  const afterIncompleteEmpty = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
  expect(afterIncompleteEmpty.map(s => s.fare.sourceKey).sort()).toEqual([
    "tp-2026-12-old",
    "tp-2026-12-top30",
    "tp-2027-01-old",
  ]);
});

it("records one daily history point even when price stays unchanged and prunes stale data beyond retention windows", async () => {
  let time = Date.parse("2026-12-01T12:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "REC", cabin: "economy" }], now());

  const stableCash = new class extends BaseCashProvider {
    readonly id = "travelpayouts";
    readonly compliance = mock.cash.compliance;
    async fetchFares() {
      return providerSuccess(this.id, now(), [{
        kind: "cash" as const,
        providerId: this.id,
        origin: "GRU",
        destination: "REC",
        departDate: "2026-12-20",
        cabin: "economy" as const,
        operatingCarriers: ["G3"],
        flightNumbers: ["G31500"],
        stops: 0,
        durationMin: 185,
        price: { amount: 680, currency: "BRL" },
        availability: "cached" as const,
        isSynthetic: false,
        observedAt: now().toISOString(),
        sourceKey: "stable-rec-offer",
      }], 5, true);
    }
  }();

  const worker = new MonitoringWorker(repo, { cash: stableCash, award: mock.award }, { now, horizonDays: 1 });
  for (let day = 0; day < 5; day++) {
    time = Date.parse("2026-12-01T12:00:00Z") + day * 86_400_000;
    await worker.runOnce();
  }
  const history = await repo.history({
    routeIds: [route.id],
    since: new Date("2026-11-01T00:00:00Z"),
    until: new Date("2026-12-10T00:00:00Z"),
    synthetic: false,
  });
  expect(history.length).toBeGreaterThanOrEqual(5);

  // Advance 95 days: pruneStaleData deactivates past/expired snapshots and deletes >90d history
  const pruneNow = new Date(Date.parse("2026-12-05T12:00:00Z") + 95 * 86_400_000);
  const pruned = await repo.pruneStaleData!(pruneNow, { historyRetentionDays: 90, inactiveSnapshotDays: 7 });
  expect(pruned.deactivatedSnapshots).toBeGreaterThan(0);
  expect(pruned.deletedHistory).toBeGreaterThanOrEqual(5);
  expect(await repo.routeSnapshots(route.id)).toHaveLength(0);
});

it("respects alert date windows in monthly collection and preserves offers outside collected months", async () => {
  const now = () => new Date("2026-12-07T12:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);

  // Create an active alert for GRU -> LIS in April 2027 (4th month ahead)
  await repo.createAlert("owner-1", {
    name: "Lisboa abril 2027",
    originIatas: ["GRU"],
    destinationIatas: ["LIS"],
    departFrom: "2027-04-05",
    departTo: "2027-04-25",
    cabins: ["economy"],
    mode: "cash",
    programs: [],
    maxCashBrl: 3500,
    maxMiles: null,
    minCpmBrl: null,
    userCpmCostBrl: null,
    minDealScore: 60,
    verdictFilter: [],
    directOnly: false,
    minSeats: 1,
    cooldownSeconds: 21600,
    isActive: true,
  }, now());

  const [route] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "economy" });
  // Seed an existing offer in May 2027 (outside the April alert window, e.g., from LiveSearchCoordinator)
  const [seedClaim] = await repo.claimRoutes([route.id], "live-seed", now());
  const mayFare = {
    kind: "cash" as const,
    providerId: "travelpayouts",
    origin: "GRU",
    destination: "LIS",
    departDate: "2027-05-12",
    cabin: "economy" as const,
    operatingCarriers: ["TP"],
    flightNumbers: ["TP82"],
    stops: 0,
    durationMin: 600,
    price: { amount: 2900, currency: "BRL" },
    availability: "cached" as const,
    isSynthetic: false,
    observedAt: now().toISOString(),
    sourceKey: "live-may-offer",
  };
  await repo.finish(seedClaim, {
    snapshots: [{
      routeId: route.id,
      fingerprint: "fp-live-may-offer",
      fare: mayFare,
      scoring: {
        pricing: { cashOriginal: mayFare.price, cashBrl: 2900, taxesOriginal: null, taxesBrl: null, fxRateUsed: null, fxQuotedAt: null, cashReferenceBrl: 2900 },
        cpm: { achievedBrl: null, referenceCostBrl: null, awardEffectiveCostBrl: null, savingsBrl: null, savingsPct: null, verdict: "CASH", verdictLabelPtBr: "VALE DINHEIRO", reason: "MISSING_CASH_REFERENCE" },
        dealScore: { total: 65, label: "Bom Negócio", breakdown: { cpm: 0, historical: 0, quality: 0, availability: 40, penalties: 0 } },
        warnings: [],
      },
      expiresAt: "2026-12-08T12:00:00.000Z",
    }],
    invalidate: [],
    updates: {},
  }, now());

  const monthCalls: string[] = [];
  const monthlyCash = new class extends BaseCashProvider {
    readonly id = "travelpayouts";
    readonly compliance = mock.cash.compliance;
    async fetchFares(): Promise<never> { throw new Error("should use fetchMonthFares"); }
    async fetchMonthFares(origin: string, destination: string, month: string) {
      monthCalls.push(`${origin}-${destination}:${month}`);
      return providerSuccess(this.id, now(), [{
        ...mayFare,
        departDate: `${month}-15`,
        price: { amount: 3100, currency: "BRL" },
        sourceKey: `tp-${month}-15`,
      }], 5, false);
    }
  }();

  await new MonitoringWorker(repo, { cash: monthlyCash, award: mock.award }, { now, monthsPerRun: 2 }).runOnce();

  expect(monthCalls).toEqual(["GRU-LIS:2027-04"]);
  const activeKeys = (await repo.routeSnapshots(route.id))
    .filter(s => s.fare.kind === "cash")
    .map(s => s.fare.sourceKey)
    .sort();
  expect(activeKeys).toEqual(["live-may-offer", "tp-2027-04-15"]);
});

it("immediately collects awards when switching from award_unconfigured to a real award provider", async () => {
  let time = Date.parse("2026-12-07T12:00:00Z");
  const now = () => new Date(time);
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const { BaseAwardProvider, providerFailure } = await import("../providers/base");
  const unconfiguredAward = new class extends BaseAwardProvider {
    readonly id = "award_unconfigured";
    readonly compliance = mock.award.compliance;
    async fetchFares() { return providerFailure(this.id, now(), "NOT_CONFIGURED"); }
  }();
  await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now());
  await new MonitoringWorker(repo, { cash: mock.cash, award: unconfiguredAward }, { now, horizonDays: 1 }).runOnce();

  // Only 5 minutes later, a real award provider is plugged in while cash is due again (or route is claimed)
  time += 61 * 60_000;
  await new MonitoringWorker(repo, { cash: mock.cash, award: mock.award }, { now, horizonDays: 1 }).runOnce();
  const [route] = await repo.routeStates({});
  expect(route.awardProviderId).toBe(mock.award.id);
  expect(route.lastAwardStatus).toBe("OK");
});

it("caps concurrent route refreshes to avoid exhausting the worker DB pool", async () => {
  const now = () => new Date("2026-12-07T12:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  let active = 0;
  let peak = 0;
  const slowCash = new class extends BaseCashProvider {
    readonly id = "slow_cash";
    readonly compliance = mock.cash.compliance;
    async fetchFares(query: Parameters<BaseCashProvider["fetchFares"]>[0]) {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active--;
      return mock.cash.fetchFares(query);
    }
  }();

  await repo.ensureRoutes(
    [
      { origin: "GRU", destination: "LIS", cabin: "economy" },
      { origin: "GIG", destination: "LIS", cabin: "economy" },
      { origin: "GRU", destination: "MAD", cabin: "economy" },
      { origin: "GRU", destination: "CDG", cabin: "economy" },
      { origin: "GRU", destination: "MIA", cabin: "economy" },
      { origin: "GRU", destination: "SCL", cabin: "economy" },
    ],
    now(),
  );

  await new MonitoringWorker(repo, { cash: slowCash, award: mock.award }, { now, batchSize: 6, concurrency: 2, horizonDays: 1 }).runOnce();
  expect(peak).toBeLessThanOrEqual(2);
  expect(peak).toBeGreaterThan(0);
});

it("keeps the cheapest fare when a monthly batch repeats the same offer at two prices", async () => {
  const now = () => new Date("2026-12-07T12:00:00Z");
  const repo = new MemoryMonitoringRepository();
  const mock = new MockFlightProvider({}, now);
  const offer = (amount: number) => ({
    kind: "cash" as const, providerId: "travelpayouts", origin: "GRU", destination: "REC", departDate: "2027-01-15",
    cabin: "economy" as const, operatingCarriers: ["G3"], flightNumbers: ["G31500"], stops: 0, durationMin: 190,
    price: { amount, currency: "BRL" }, availability: "unconfirmed" as const, isSynthetic: false,
    observedAt: now().toISOString(), sourceKey: "GRU|REC|2027-01-15T10:00:00-03:00|G3|G31500|0",
  });
  const monthlyCash = new class extends BaseCashProvider {
    readonly id = "travelpayouts";
    readonly compliance = mock.cash.compliance;
    async fetchFares(): Promise<never> { throw new Error("should use fetchMonthFares"); }
    async fetchMonthFares(_origin: string, _destination: string, month: string) {
      return providerSuccess(this.id, now(), month === "2027-01" ? [offer(400), offer(550)] : [], 1, true);
    }
  }();
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "REC", cabin: "economy" }], now());
  await new MonitoringWorker(repo, { cash: monthlyCash, award: mock.award }, { now, monthsPerRun: 2 }).runOnce();
  const cash = (await repo.routeSnapshots(route.id)).filter(snapshot => snapshot.fare.kind === "cash");
  expect(cash).toHaveLength(1);
  expect(cash[0].fare.kind === "cash" && cash[0].fare.price.amount).toBe(400);
});

it("cobre todas as datas da janela mesmo com passo de sete dias", async () => {
  const repo = new MemoryMonitoringRepository();
  let current = new Date("2027-01-01T12:00:00Z");
  const now = () => current;
  const mock = new MockFlightProvider({}, now);
  const days = new Set<string>();
  const fetchFares = mock.award.fetchFares.bind(mock.award);
  mock.award.fetchFares = query => { days.add(query.departDate); return fetchFares(query); };
  await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], now());
  const worker = new MonitoringWorker(repo, mock, { now, horizonDays: 14, datesPerRun: 4, dateStepDays: 7 });
  for (let i = 0; i < 4; i++) {
    await worker.runOnce();
    current = new Date(+current + 3600_000);
  }
  expect(days.size).toBe(14);
});
