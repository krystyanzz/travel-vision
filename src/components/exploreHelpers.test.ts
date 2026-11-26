import { describe, expect, it } from "vitest";
import type { FareItem, NormalizedAwardFare, NormalizedCashFare } from "@/core/contracts";
import { DealScoringEngine } from "@/core/cpm/engine";
import { buildExploreSearchParams } from "@/lib/exploreApi";
import { formatCacheAge, parseIataInput, simulateCpmForItem } from "./exploreHelpers";

const now = new Date("2026-11-26T12:00:00Z");

const baseAward: NormalizedAwardFare = {
  kind: "award",
  providerId: "mock_award",
  sourceKey: "smiles",
  origin: "GRU",
  destination: "LIS",
  departDate: "2027-03-10",
  cabin: "business",
  program: "smiles",
  miles: 100000,
  taxes: { amount: 82.64, currency: "EUR" },
  operatingCarriers: ["TP"],
  flightNumbers: ["TP88"],
  stops: 0,
  durationMin: 575,
  seatsAvailable: 2,
  availability: "mock",
  isSynthetic: true,
  observedAt: now.toISOString(),
};

const baseCash: NormalizedCashFare = {
  kind: "cash",
  providerId: "mock_cash",
  sourceKey: "cash",
  origin: "GRU",
  destination: "LIS",
  departDate: "2027-03-10",
  cabin: "business",
  price: { amount: 4500, currency: "BRL" },
  operatingCarriers: ["TP"],
  flightNumbers: ["TP88"],
  stops: 0,
  durationMin: 575,
  availability: "mock",
  isSynthetic: true,
  observedAt: now.toISOString(),
};

const fx = {
  EUR: { sell: 6.0522, quotedAt: now.toISOString(), sourceId: "bcb-ptax" as const, isSynthetic: true as const },
};

const engine = new DealScoringEngine(() => now);
const initialScoring = engine.evaluate({ fare: baseAward, cash: baseCash, fx, minRouteDurationMin: 575 });

const sampleAward: FareItem = {
  ...initialScoring,
  id: 101,
  kind: "award",
  providerId: baseAward.providerId,
  isSynthetic: true,
  availability: "mock",
  origin: baseAward.origin,
  destination: baseAward.destination,
  departDate: baseAward.departDate,
  cabin: baseAward.cabin,
  program: baseAward.program,
  programName: "Smiles",
  operatingCarriers: baseAward.operatingCarriers,
  flightNumbers: baseAward.flightNumbers,
  stops: baseAward.stops,
  durationMin: baseAward.durationMin,
  seatsAvailable: baseAward.seatsAvailable,
  observedAt: baseAward.observedAt,
  priceHistory: [],
};

describe("Explore UI helpers & real-time CPM slider", () => {
  it("recalcula veredito e Deal Score em paridade exata com DealScoringEngine em toda faixa do slider", () => {
    for (const pointCost of [15, 17.5, 36.5, 37.04, 40, 43.48, 55, 95, 120]) {
      const simulated = simulateCpmForItem(sampleAward, pointCost);
      const expected = engine.evaluate({
        fare: baseAward,
        cash: baseCash,
        fx,
        minRouteDurationMin: 575,
        userCpmCostBrl: pointCost,
      });

      expect(simulated.achievedBrl).toBe(expected.cpm.achievedBrl);
      expect(simulated.awardEffectiveCostBrl).toBe(expected.cpm.awardEffectiveCostBrl);
      expect(simulated.savingsBrl).toBe(expected.cpm.savingsBrl);
      expect(simulated.verdict).toBe(expected.cpm.verdict);
      expect(simulated.verdictLabelPtBr).toBe(expected.cpm.verdictLabelPtBr);
      expect(simulated.dealScore.total).toBe(expected.dealScore.total);
      expect(simulated.dealScore.label).toBe(expected.dealScore.label);
    }

    const low = simulateCpmForItem(sampleAward, 17.5);
    const high = simulateCpmForItem(sampleAward, 55);
    expect(low.verdict).toBe("MILES");
    expect(high.verdict).toBe("CASH");
    expect(high.dealScore.total).toBeLessThan(low.dealScore.total);
  });

  it("normaliza entradas multi-IATA (com limite de 20) e monta query params corretamente", () => {
    expect(parseIataInput("vix, gru gig 123 gru")).toEqual(["VIX", "GRU", "GIG"]);
    const qs = buildExploreSearchParams({
      origins: ["VIX", "GRU", "GIG"],
      destinations: ["LIS"],
      cabin: "business",
      mode: "award",
      programs: ["smiles", "avios"],
      minDealScore: 75,
      verdict: "MILES",
      directOnly: true,
      userCpmCostBrl: 22,
      simulateError: false,
    }).toString();
    expect(qs).toContain("origins=VIX%2CGRU%2CGIG");
    expect(qs).toContain("minDealScore=75");
    expect(qs).toContain("verdict=MILES");
    expect(qs).toContain("userCpmCostBrl=22.00");
  });

  it("formata idade do cache de forma legível", () => {
    expect(formatCacheAge(null)).toBe("sem registro");
    expect(formatCacheAge(5)).toBe("agora mesmo");
    expect(formatCacheAge(45)).toBe("há 45 s");
    expect(formatCacheAge(180)).toBe("há 3 min");
    expect(formatCacheAge(7500)).toBe("há 2 h 5 min");
  });
});
