import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { GET as explore } from "./route";
import { GET as deals } from "../deals/route";
import { GET as listAlerts, POST } from "../alerts/route";
import { DELETE, PATCH } from "../alerts/[id]/route";
import { exploreResponseSchema } from "../../../core/contracts";
beforeAll(() => {
  vi.stubEnv("PROVIDER_MODE", "mock");
  vi.stubEnv("DATABASE_URL", "");
});
afterAll(() => vi.unstubAllEnvs());
const base = "http://localhost/api";
const get = (path: string) => new Request(base + path);
const write = (path: string, method: string, body?: unknown, owner?: string) => new Request(base + path, {
  method, headers: { "Content-Type": "application/json", ...(owner ? { "x-owner-id": owner } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});

it("explores cached multi-IATA fixtures with stable ranking and route history", async () => {
  const query = "/explore?origins=GRU,GIG&destinations=LIS,MIA&mode=award&limit=2";
  const response = await explore(get(query));
  expect(response.status).toBe(200);
  const first = exploreResponseSchema.parse(await response.json());
  expect(first.items).toHaveLength(2);
  expect(first.items.every(item => item.isSynthetic && item.priceHistory.length >= 14)).toBe(true);
  const second = exploreResponseSchema.parse(await (await explore(get(query + "&cursor=" + first.pagination.nextCursor))).json());
  expect(second.items.some(item => first.items.some(previous => previous.id === item.id))).toBe(false);
});

it("surfaces simulated provider errors with cached data", async () => {
  const body = exploreResponseSchema.parse(await (await explore(get("/explore?simulateError=1"))).json());
  expect(body.cache).toMatchObject({ status: "stale", providerStatus: "PROVIDER_ERROR" });
  expect(body.items.length).toBeGreaterThan(0);
});

it("validates filters and defaults deals to score 70", async () => {
  expect((await explore(get("/explore?directOnly=banana"))).status).toBe(400);
  expect((await explore(get("/explore?cursor=90:invalid"))).status).toBe(400);
  expect((await listAlerts(get("/alerts?cursor=invalid"))).status).toBe(400);
  const body = exploreResponseSchema.parse(await (await deals(get("/deals"))).json());
  expect(body.items.length).toBeGreaterThan(0);
  expect(body.items.every(item => item.dealScore.total >= 70)).toBe(true);
});

it("recalculates the ranking and verdict filters with a personal milheiro cost", async () => {
  const params = "/explore?origins=GRU&destinations=LIS&mode=award&programs=smiles&limit=100";
  const baseline = exploreResponseSchema.parse(await (await explore(get(params + "&verdict=MILES"))).json());
  expect(baseline.items.length).toBeGreaterThan(0);
  const adjusted = exploreResponseSchema.parse(await (await explore(get(params + "&userCpmCostBrl=10000&verdict=CASH"))).json());
  expect(adjusted.items.some(item => item.id === baseline.items[0].id)).toBe(true);
  expect(adjusted.items.every(item => item.cpm.verdict === "CASH" && item.cpm.referenceCostBrl === 10000)).toBe(true);
});

it("creates, edits and deletes alerts with owner isolation", async () => {
  const response = await POST(write("/alerts", "POST", {
    name: "Lisboa", origins: ["GRU"], destinations: ["LIS"],
    departFrom: "2027-03-01", departTo: "2027-03-31",
  }));
  expect(response.status).toBe(201);
  const { publicId } = await response.json();
  const ctx = { params: Promise.resolve({ id: String(publicId).toUpperCase() }) };
  expect((await PATCH(write("/alerts/" + publicId, "PATCH", { minDealScore: 80 }), ctx)).status).toBe(200);
  expect((await DELETE(write("/alerts/" + publicId, "DELETE", undefined,
    "a3a72140-986e-4918-88fe-dc4ac4a96246"), ctx)).status).toBe(404);
  expect(await (await listAlerts(get("/alerts"))).json()).toMatchObject({ items: [{ minDealScore: 80 }] });
  expect((await DELETE(write("/alerts/" + publicId, "DELETE"), ctx)).status).toBe(204);
});

it("rejects invalid airports and dates and only records demand for existing routes", async () => {
  const { repo } = await (await import("../../../core/db/runtime")).monitoringRuntime();
  for (const params of ["departFrom=2099-12-30", "departTo=2099-12-30", "origins=ZZZ"]) {
    const response = await explore(get("/explore?" + params));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  }
  const before = await repo.routeStates({});
  const response = await explore(get("/explore?origins=GRU&destinations=LIS,FRA&departFrom=" +
    new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10)));
  expect(response.status).toBe(200);
  expect((await repo.routeStates({})).map(({ id, departFrom, departTo }) => [id, departFrom, departTo]))
    .toEqual(before.map(({ id, departFrom, departTo }) => [id, departFrom, departTo]));
});

it("bounds personalized ranking to three database pages", async () => {
  const { repo, synthetic } = await (await import("../../../core/db/runtime")).monitoringRuntime();
  const { exploreCached } = await import("../../../core/db/explore");
  const rows = await repo.listSnapshots({ mode: "both", limit: 100, synthetic, today: new Date().toISOString().slice(0, 10) });
  expect(rows).toHaveLength(101);
  const list = vi.spyOn(repo, "listSnapshots").mockResolvedValueOnce(rows).mockResolvedValueOnce(rows).mockResolvedValueOnce(rows).mockResolvedValue([]);
  try {
    await exploreCached(repo, synthetic, { mode: "both", limit: 5, userCpmCostBrl: 100 });
    expect(list).toHaveBeenCalledTimes(3);
  } finally { list.mockRestore(); }
});

it("enforces twenty pairs per rule and ten active rules per owner", async () => {
  const owner = "2e9bbe46-866f-4984-8d9d-044a153ae8ea";
  const payload = { name: "Teste", origins: ["GRU"], destinations: ["LIS"], departFrom: "2027-03-01", departTo: "2027-03-31" };
  const create = (body: unknown) => POST(write("/alerts", "POST", body, owner));
  expect((await create({ ...payload, origins: ["GRU", "VIX", "GIG", "BSB", "REC"],
    destinations: ["LIS", "CDG", "LHR", "MIA", "JFK"] })).status).toBe(400);
  const attempts = await Promise.all(Array.from({ length: 11 }, () => create(payload)));
  expect(attempts.map(response => response.status).sort()).toEqual([...Array(10).fill(201), 400]);
  const paused = await create({ ...payload, isActive: false });
  expect(paused.status).toBe(201);
  const { publicId } = await paused.json();
  expect((await PATCH(write("/alerts/" + publicId, "PATCH", { isActive: true }, owner),
    { params: Promise.resolve({ id: publicId }) })).status).toBe(400);
});

it("recomputes a shared route window on pause and delete across owners", async () => {
  const { MemoryMonitoringRepository } = await import("../../../core/db/memoryRepo");
  const { parsedAlertDraftSchema } = await import("../../../core/contracts");
  const repo = new MemoryMonitoringRepository();
  const now = new Date("2027-01-01");
  const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["VIX"], destinationIatas: ["LIS"],
    departFrom: "2027-02-01", departTo: "2027-02-20" });
  const a = await repo.createAlert("5088bd59-d885-481a-8b01-dd09e7a528dd", draft, now);
  const b = await repo.createAlert("bd45157e-56b0-4ea7-8280-fba32bc72fa9",
    { ...draft, departFrom: "2027-01-10", departTo: "2027-03-01" }, now);
  const window = async () => (await repo.routeStates({})).map(({ departFrom, departTo }) => [departFrom, departTo]);
  expect(await window()).toEqual([["2027-01-10", "2027-03-01"]]);
  await repo.patchAlert(b.ownerId, b.publicId, { isActive: false }, now);
  expect(await window()).toEqual([["2027-02-01", "2027-02-20"]]);
  await repo.deleteAlert(a.ownerId, a.publicId);
  expect(await window()).toEqual([[undefined, undefined]]);
});

it("caps demand writes per client IP without rejecting reads", async () => {
  const { repo } = await (await import("../../../core/db/runtime")).monitoringRuntime();
  const prioritize = vi.spyOn(repo, "prioritizeRoutes");
  try {
    const search = (ip: string) => explore(new Request(base + "/explore?origins=GRU&destinations=LIS", {
      headers: { "x-forwarded-for": ip },
    }));
    const results = await Promise.all(Array.from({ length: 12 }, () => search("192.0.2.60")));
    expect(results.every(response => response.ok)).toBe(true);
    expect(prioritize).toHaveBeenCalledTimes(10);
    expect((await search("192.0.2.61")).ok).toBe(true);
    expect(prioritize).toHaveBeenCalledTimes(11);
    expect(prioritize.mock.calls.every(([ids]) => ids.length > 0 && ids.every(id => /^\d+$/.test(id)))).toBe(true);
  } finally { prioritize.mockRestore(); }
});

it("filters awards by minimum seats and exposes safe provider capabilities", async () => {
  const body = exploreResponseSchema.parse(await (await explore(get("/explore?mode=award&minSeats=2&limit=100"))).json());
  expect(body.items.length).toBeGreaterThan(0);
  expect(body.items.every(item => item.kind === "award" && (item.seatsAvailable ?? 0) >= 2)).toBe(true);
  expect(body.capabilities).toEqual({ mode: "mock", awardLive: false, premiumCashLive: false, economyCashLive: false,
    activeAwardProvider: null, activeCashProviders: [] });
  const capped = exploreResponseSchema.parse(await (await explore(get("/explore?mode=award&maxMiles=60000&limit=100"))).json());
  expect(capped.items.every(item => (item.pricing.miles ?? 0) <= 60000)).toBe(true);
  for (const invalid of ["minSeats=0", "minSeats=10", "minSeats=x"]) {
    expect((await explore(get("/explore?" + invalid))).status).toBe(400);
  }
});

it("expande a região metropolitana antes de consultar", async () => {
  const response = await explore(get("/explore?destinations=BUE,EZE"));
  expect(response.status).toBe(200);
  expect((await response.json()).query.destinations).toEqual(["EZE", "AEP"]);
});
