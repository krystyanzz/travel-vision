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
  expect(rows.every(row => row.expiresAt === "2026-11-25T03:00:00.000Z")).toBe(true);
});
