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
