import { describe, expect, it } from "vitest";
import type { FareItem, NormalizedAwardFare, NormalizedCashFare } from "@/core/contracts";
import { DealScoringEngine } from "@/core/cpm/engine";
import { buildExploreSearchParams } from "@/lib/exploreApi";
import {
  awardEquivalent,
  countExploreSheetFilters,
  formatCacheAge,
  groupOffersByDestination,
  parseIataInput,
  simulateCpmForItem,
} from "./exploreHelpers";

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

it("groups actual fares by destination and keeps the highlighted itinerary and its comparison intact", () => {
  const cheapest = { ...sampleAward, stops: 1, destination: "MAD" };
  const later = { ...cheapest, departDate: "2027-03-11", stops: 0, pricing: { ...cheapest.pricing, miles: 140000 } };
  const other = { ...later, program: "avios" };
  const cash = { ...later, kind: "cash" as const, pricing: { ...later.pricing, cashBrl: 3200 } };
  const [mad, unknown] = groupOffersByDestination([later, cheapest, other, cash, { ...cash, destination: "ZZZ" }]);
  expect(mad).toMatchObject({ bestItem: cheapest, bestAward: cheapest, bestCash: cash, hasDirect: false, datesCount: 2 });
  expect(mad.byProgram).toEqual([cheapest, other]);
  expect(mad.country).toBe("Espanha");
  expect(mad.lat).toEqual(expect.any(Number));
  expect(mad.referenceSweetSpot?.id).toBe("iberia-gru-mad-business");
  expect(awardEquivalent(mad.bestItem, 20)).toEqual(awardEquivalent(cheapest, 20));
  expect(unknown.city).toBe("ZZZ");
  expect(unknown.lat).toBeUndefined();
});

it("mantém referência na mesma cabine e separa sweet spot de Executiva para tarifas Econômicas", () => {
  const econMadrid: FareItem = {
    ...sampleAward,
    id: 202,
    kind: "cash",
    origin: "GRU",
    destination: "MAD",
    cabin: "economy",
    program: undefined,
    programName: undefined,
    pricing: {
      miles: undefined,
      taxesBrl: undefined,
      taxesOriginal: undefined,
      fxRateUsed: undefined,
      cashBrl: 1916,
      cashReferenceBrl: 1916,
    },
  };
  const [mad] = groupOffersByDestination([econMadrid]);
  expect(mad.referenceSweetSpot).toBeUndefined();
  expect(mad.premiumSweetSpot?.id).toBe("iberia-gru-mad-business");
});

it("conta filtros ativos do painel mobile sem contar a origem (que fica ao lado no topo)", () => {
  expect(
    countExploreSheetFilters({
      origins: ["GRU"],
      destinations: [],
      cabin: "",
      mode: "both",
      programs: [],
      directOnly: false,
      minSeats: null,
      maxMiles: null,
      userCpmCostBrl: null,
    }),
  ).toBe(0);
  expect(
    countExploreSheetFilters({
      origins: ["GRU"],
      destinations: ["LIS", "MAD"],
      cabin: "business",
      mode: "award",
      programs: ["smiles"],
      directOnly: true,
      minSeats: 2,
      maxMiles: 90_000,
      userCpmCostBrl: 20,
    }),
  ).toBe(8);
});
