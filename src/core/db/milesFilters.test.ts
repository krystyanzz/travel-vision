import { describe, expect, it } from "vitest";
import { exploreQuerySchema, type NormalizedAwardFare, type NormalizedCashFare, type NormalizedFare } from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import { MemoryMonitoringRepository } from "./memoryRepo";

const now = new Date("2027-01-10T12:00:00Z");
const engine = new DealScoringEngine(() => now);

function award(seats: number | undefined, miles: number, program = "smiles"): NormalizedAwardFare {
  return { kind: "award", providerId: "seats_aero", sourceKey: `${program}-${miles}-${seats}`, origin: "GRU", destination: "MAD",
    departDate: "2027-02-14", cabin: "business", program, miles, taxes: { amount: 480, currency: "BRL" },
    operatingCarriers: ["IB"], flightNumbers: [], stops: 0, seatsAvailable: seats, availability: "cached",
    isSynthetic: false, observedAt: now.toISOString() };
}
const cash: NormalizedCashFare = { kind: "cash", providerId: "google_flights_serpapi", sourceKey: "cash", origin: "GRU",
  destination: "MAD", departDate: "2027-02-14", cabin: "business", price: { amount: 9840, currency: "BRL" },
  operatingCarriers: ["IB"], flightNumbers: ["IB6824"], stops: 0, availability: "unconfirmed", isSynthetic: false,
  observedAt: now.toISOString() };

async function seeded() {
  const repo = new MemoryMonitoringRepository();
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "MAD", cabin: "business" }], now);
  const [claim] = await repo.claimRoutes([route.id], "test", now);
  const fares: NormalizedFare[] = [award(1, 42500, "avios"), award(4, 57500), award(undefined, 90000), cash];
  await repo.finish(claim, { invalidate: [], updates: {}, snapshots: fares.map((fare, index) => ({
    routeId: route.id, fingerprint: "fp-" + index, fare, scoring: engine.evaluate({ fare }),
    expiresAt: new Date(now.getTime() + 3_600_000).toISOString() })) }, now);
  return repo;
}
const base = { mode: "both", limit: 25, synthetic: false, today: "2027-01-10" } as const;

describe("miles-first filters", () => {
  it("validates minSeats between 1 and 9 seats", () => {
    expect(exploreQuerySchema.parse({ minSeats: "2" }).minSeats).toBe(2);
    expect(exploreQuerySchema.safeParse({ minSeats: "0" }).success).toBe(false);
    expect(exploreQuerySchema.safeParse({ minSeats: "10" }).success).toBe(false);
    expect(exploreQuerySchema.safeParse({ minSeats: "dois" }).success).toBe(false);
  });

  it("keeps only awards with confirmed seats >= minSeats while cash references stay visible", async () => {
    const repo = await seeded();
    const rows = await repo.listSnapshots({ ...base, minSeats: 2 });
    expect(rows.map(row => row.fare.kind === "award" ? row.fare.miles : "cash").sort()).toEqual([57500, "cash"].sort());
    expect((await repo.listSnapshots({ ...base, minSeats: 1, mode: "award" })).map(row => row.fare.seatsAvailable).sort())
      .toEqual([1, 4]);
  });

  it("combines maxMiles, programs and minSeats on award rows", async () => {
    const repo = await seeded();
    const rows = await repo.listSnapshots({ ...base, mode: "award", maxMiles: 60000, programs: ["avios"], minSeats: 1 });
    expect(rows.map(row => row.fare.kind === "award" && row.fare.program)).toEqual(["avios"]);
    expect(await repo.listSnapshots({ ...base, mode: "award", maxMiles: 40000 })).toEqual([]);
  });

  it("expands the Avios group filter to match avios, iberia and qatar while preserving issuer names", async () => {
    const repo = new MemoryMonitoringRepository();
    const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "MAD", cabin: "business" }], now);
    const [claim] = await repo.claimRoutes([route.id], "test", now);
    const fares: NormalizedFare[] = [award(2, 42500, "iberia"), award(2, 70000, "qatar"), award(2, 45000, "avios"), award(2, 80000, "smiles")];
    await repo.finish(claim, { invalidate: [], updates: {}, snapshots: fares.map((fare, index) => ({
      routeId: route.id, fingerprint: "av-" + index, fare, scoring: engine.evaluate({ fare }),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString() })) }, now);
    const rows = await repo.listSnapshots({ ...base, mode: "award", programs: ["avios"] });
    expect(rows.map(row => row.fare.kind === "award" && row.fare.program).sort()).toEqual(["avios", "iberia", "qatar"]);
  });

  it("claims only the requested routes and leaves unrelated routes unlocked", async () => {
    const repo = new MemoryMonitoringRepository();
    const [target, other] = await repo.ensureRoutes([
      { origin: "GRU", destination: "MAD", cabin: "business" }, { origin: "GIG", destination: "LIS", cabin: "economy" }], now);
    const claims = await repo.claimRoutes([target.id], "on-demand", now);
    expect(claims.map(claim => claim.id)).toEqual([target.id]);
    expect(await repo.claimRoutes([target.id], "again", now)).toEqual([]);
    expect((await repo.claim(10, "worker", now)).map(claim => claim.id)).toEqual([other.id]);
  });
});
