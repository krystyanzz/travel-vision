import { describe, expect, it } from "vitest";
import type { FareItem } from "@/core/contracts";
import { buildExploreSearchParams } from "@/lib/exploreApi";
import { formatCacheAge, parseIataInput, simulateCpmForItem } from "./exploreHelpers";

const sampleAward: FareItem = {
  id: 101,
  kind: "award",
  providerId: "mock_award",
  isSynthetic: true,
  availability: "mock",
  origin: "GRU",
  destination: "LIS",
  departDate: "2027-03-10",
  cabin: "business",
  program: "smiles",
  programName: "Smiles",
  operatingCarriers: ["TP"],
  flightNumbers: ["TP88"],
  stops: 0,
  durationMin: 575,
  seatsAvailable: 2,
  observedAt: "2026-11-26T12:00:00Z",
  priceHistory: [],
  pricing: {
    miles: 100000,
    taxesBrl: 500,
    taxesOriginal: { amount: 500, currency: "BRL" },
    cashReferenceBrl: 4500,
    cashReferenceProviderId: "mock_cash",
  },
  cpm: {
    achievedBrl: 40,
    referenceCostBrl: 17.5,
    awardEffectiveCostBrl: 2250,
    savingsBrl: 2250,
    savingsPct: 50,
    verdict: "MILES",
    verdictLabelPtBr: "VALE MILHAS",
    reason: "ABOVE_REFERENCE",
  },
  dealScore: {
    total: 88,
    label: "Achado Raro",
    breakdown: { cpm: 45, historical: 18, quality: 20, availability: 5, penalties: 0 },
  },
  warnings: [],
};

describe("Explore UI helpers & real-time CPM slider", () => {
  it("recalcula veredito MILES -> HOLD -> CASH conforme o slider de custo do milheiro sobe", () => {
    const miles = simulateCpmForItem(sampleAward, 17.5);
    expect(miles.achievedBrl).toBe(40);
    expect(miles.verdict).toBe("MILES");
    expect(miles.verdictLabelPtBr).toBe("VALE MILHAS");
    expect(miles.savingsBrl).toBe(2250);

    const hold = simulateCpmForItem(sampleAward, 40);
    expect(hold.verdict).toBe("HOLD");
    expect(hold.verdictLabelPtBr).toBe("AGUARDAR");

    const cash = simulateCpmForItem(sampleAward, 55);
    expect(cash.verdict).toBe("CASH");
    expect(cash.verdictLabelPtBr).toBe("VALE DINHEIRO");
    expect(cash.savingsBrl).toBe(-1500);
  });

  it("normaliza entradas multi-IATA e monta query params corretamente", () => {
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
  });

  it("formata idade do cache de forma legível", () => {
    expect(formatCacheAge(null)).toBe("sem registro");
    expect(formatCacheAge(5)).toBe("agora mesmo");
    expect(formatCacheAge(45)).toBe("há 45 s");
    expect(formatCacheAge(180)).toBe("há 3 min");
    expect(formatCacheAge(7500)).toBe("há 2 h 5 min");
  });
});
