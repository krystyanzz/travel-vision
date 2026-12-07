import { describe, expect, it } from "vitest";
import { openStore } from "../robots/store";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { flexSearchWithMonitoring } from "./withMonitoring";
import { dayPricesWithMonitoring } from "../search/monitoringCalendar";
import type { SnapshotWrite } from "../db/repository";

function makeCashSnapshot(routeId: string, origin: string, destination: string, departDate: string, amount: number): SnapshotWrite {
  return {
    routeId,
    fingerprint: `fp-${origin}-${destination}-${departDate}-${amount}`,
    fare: {
      kind: "cash",
      providerId: "travelpayouts",
      origin,
      destination,
      departDate,
      cabin: "economy",
      operatingCarriers: ["LA"],
      flightNumbers: ["LA100"],
      stops: 0,
      durationMin: 180,
      price: { amount, currency: "BRL" },
      availability: "cached",
      isSynthetic: false,
      observedAt: "2026-12-07T12:00:00.000Z",
      sourceKey: `tp-${origin}-${destination}-${departDate}`,
    },
    scoring: {
      pricing: {
        cashOriginal: { amount, currency: "BRL" },
        cashBrl: amount,
        taxesOriginal: null,
        taxesBrl: null,
        fxRateUsed: null,
        fxQuotedAt: null,
        cashReferenceBrl: amount,
      },
      cpm: {
        achievedBrl: null,
        referenceCostBrl: null,
        awardEffectiveCostBrl: null,
        savingsBrl: null,
        savingsPct: null,
        verdict: "CASH",
        verdictLabelPtBr: "VALE DINHEIRO",
        reason: "MISSING_CASH_REFERENCE",
      },
      dealScore: {
        total: 72,
        label: "Bom Negócio",
        breakdown: { cpm: 0, historical: 0, quality: 0, availability: 45, penalties: 0 },
      },
      warnings: [],
    },
    expiresAt: "2026-12-08T12:00:00.000Z",
  };
}

describe("Monitoring Neon overlay for /ferias and /calendario (Sprint B2)", () => {
  it("computes flex windows from Neon snapshots even when local SQLite store is empty", async () => {
    const store = openStore(":memory:");
    const repo = new MemoryMonitoringRepository();
    const now = new Date("2026-12-07T12:00:00Z");
    const [outRoute, backRoute] = await repo.ensureRoutes(
      [
        { origin: "GRU", destination: "REC", cabin: "economy" },
        { origin: "REC", destination: "GRU", cabin: "economy" },
      ],
      now,
    );
    const [outClaim, backClaim] = await repo.claimRoutes([outRoute.id, backRoute.id], "seed", now);
    await repo.finish(outClaim, { snapshots: [makeCashSnapshot(outRoute.id, "GRU", "REC", "2027-01-10", 420)], invalidate: [], updates: {} }, now);
    await repo.finish(backClaim, { snapshots: [makeCashSnapshot(backRoute.id, "REC", "GRU", "2027-01-17", 410)], invalidate: [], updates: {} }, now);

    const res = await flexSearchWithMonitoring(
      store,
      { origin: "GRU", destination: "REC", fromMonth: "2027-01", toMonth: "2027-01", minDays: 5, maxDays: 10, directOnly: false },
      { repo, synthetic: false, today: "2026-12-07" },
    );

    expect(res.windows.length).toBeGreaterThan(0);
    expect(res.windows[0]).toMatchObject({ departDate: "2027-01-10", returnDate: "2027-01-17", totalBrl: 830 });
  });

  it("populates calendar day prices from Neon snapshots when local SQLite store is empty", async () => {
    const store = openStore(":memory:");
    const repo = new MemoryMonitoringRepository();
    const now = new Date("2026-12-07T12:00:00Z");
    const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], now);
    const [claim] = await repo.claimRoutes([route.id], "seed", now);
    await repo.finish(claim, { snapshots: [makeCashSnapshot(route.id, "GRU", "LIS", "2027-01-15", 2450)], invalidate: [], updates: {} }, now);

    const prices = await dayPricesWithMonitoring(store, "GRU", "LIS", ["2027-01"], { repo, synthetic: false, today: "2026-12-07" });
    expect(prices["2027-01-15"]).toBe(2450);
  });
});
