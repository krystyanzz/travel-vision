import { describe, expect, it } from "vitest";
import { DealScoringEngine } from "./engine";
import type { FxRates, NormalizedAwardFare, NormalizedCashFare } from "../contracts";

const observedAt = "2026-11-25T18:12:00Z";
const engine = new DealScoringEngine(() => new Date(observedAt));
const common = { origin: "GRU", destination: "LIS", departDate: "2027-03-10",
  cabin: "business" as const, observedAt, stops: 0, durationMin: 575, operatingCarriers: ["TP"],
  flightNumbers: ["TP88"], availability: "confirmed" as const, seatsAvailable: 2, isSynthetic: false };
const award: NormalizedAwardFare = { ...common, kind: "award", providerId: "seats_aero",
  sourceKey: "award", program: "smiles", miles: 92000, taxes: { amount: 68.16, currency: "EUR" } };
const cash: NormalizedCashFare = { ...common, kind: "cash", providerId: "cash", sourceKey: "cash",
  price: { amount: 8950, currency: "BRL" } };
const fx: FxRates = { EUR: { sell: 6.0522, quotedAt: observedAt, sourceId: "bcb-ptax" },
  USD: { sell: 5.42, quotedAt: observedAt, sourceId: "bcb-ptax" } };
const history = { p10: 90000, p50: 135000, p75: 150000, sampleCount: 15 };

describe("DealScoringEngine", () => {
  it.each([["smiles", 17.5, 99], ["latam_pass", 26, 99], ["azul_fidelidade", 19, 99], ["aeroplan", 65, 84],
    ["avios", 55, 90], ["iberia", 55, 90]] as const)("uses the %s benchmark", (program, reference, score) => {
    const result = engine.evaluate({ fare: { ...award, program }, cash, fx, history });
    expect(result.cpm).toMatchObject({ achievedBrl: 92.8, referenceCostBrl: reference, verdict: "MILES" });
    expect(result.dealScore.total).toBe(score);
  });

  it("applies a personal CPM override", () => {
    expect(engine.evaluate({ fare: award, cash, fx, userCpmCostBrl: 110 }).cpm.verdict).toBe("CASH");
  });

  it("uses USD PTAX and holds when FX is absent or stale", () => {
    const fare = { ...award, taxes: { amount: 50, currency: "USD" } };
    expect(engine.evaluate({ fare, cash, fx }).pricing.taxesBrl).toBe(271);
    const missingOrStale: FxRates[] = [{}, { USD: { ...fx.USD, quotedAt: "2026-11-01T00:00:00Z" } }];
    for (const rates of missingOrStale) {
      expect(engine.evaluate({ fare, cash, fx: rates })).toMatchObject({
        cpm: { verdict: "HOLD", achievedBrl: null },
        warnings: expect.arrayContaining(["MISSING_OR_STALE_FX_RATE"]),
      });
    }
  });

  it("holds on a stale comparison before applying the high-tax veto", () => {
    const fare = { ...award, miles: 1000, taxes: { amount: 5000, currency: "BRL" } };
    expect(engine.evaluate({ fare, cash }).cpm.verdict).toBe("CASH");
    expect(engine.evaluate({ fare, cash: { ...cash, observedAt: "2026-11-20T00:00:00Z" } }).cpm)
      .toMatchObject({ verdict: "HOLD", reason: "STALE_COMPARISON_PAIR" });
  });

  it("holds in the indifference zone and uses neutral history", () => {
    const result = engine.evaluate({ fare: award, cash, fx, userCpmCostBrl: 93 });
    expect(result.cpm.verdict).toBe("HOLD");
    expect(result.dealScore.breakdown.historical).toBe(12);
    expect(result.warnings).toContain("INSUFFICIENT_HISTORY");
  });

  it("scores pure cash deterministically against p10/p50/p75", () => {
    const input = { fare: cash, history: { p10: 5000, p50: 8000, p75: 9900, sampleCount: 20 } };
    expect(engine.evaluate(input)).toEqual(engine.evaluate(input));
    expect(engine.evaluate(input)).toMatchObject({ dealScore: { total: 59 }, cpm: { verdict: "HOLD" } });
  });
});

it.each([
  [{ ...award, miles: 0 }, "INVALID_INPUT"],
  [{ ...award, taxes: undefined }, "MISSING_AWARD_TAXES"],
] as const)("holds when CPM inputs are incomplete or invalid", (fare, warning) => {
  expect(engine.evaluate({ fare, cash, fx })).toMatchObject({
    cpm: { achievedBrl: null, verdict: "HOLD", reason: warning }, warnings: expect.arrayContaining([warning]),
  });
});

it("caps the score at 65 with no equivalent cash reference", () => {
  const result = engine.evaluate({ fare: award, fx, history });
  expect(result.cpm).toMatchObject({ achievedBrl: null, verdict: "HOLD", reason: "MISSING_CASH_REFERENCE" });
  expect(result.dealScore.total).toBeLessThanOrEqual(65);
});
