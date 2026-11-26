import { expect, it } from "vitest";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { MockFlightProvider } from "../providers/mock/mockFlightProvider";
import { MonitoringWorker } from "./worker";
import { refreshDelay, refreshPolicy } from "./ttl";
import { BaseCashProvider, providerSuccess } from "../providers/base";

it("applies hot, medium and long TTLs with capped backoff", () => {
  expect(refreshPolicy(12, 0)).toMatchObject({ award: 900, cash: 900, tier: 0 });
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
  time += 16 * 60_000;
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
  time += 16 * 60_000;
  const blocked = new MockFlightProvider({ NODE_ENV: "production" }, now);
  await new MonitoringWorker(repo, blocked, { now, horizonDays: 1 }).runOnce();
  expect(await repo.routeSnapshots(route.id)).toEqual(before);
  expect((await repo.routeStates({}))[0]).toMatchObject({ lastAwardStatus: "PROVIDER_ERROR", consecutiveFailures: 1 });
});
