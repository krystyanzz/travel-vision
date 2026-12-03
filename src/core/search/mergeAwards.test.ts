import { describe, expect, it } from "vitest";
import type { NormalizedAwardFare, NormalizedCashFare, ProviderCapabilities } from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import type { SnapshotRecord } from "../db/repository";
import type { SearchResponse } from "./flights";
import { mergeMonitoringAwardsIntoSearch } from "./mergeAwards";

const NOW = new Date("2026-11-30T12:00:00Z");

function baseSearchResponse(): SearchResponse {
  return {
    query: { origin: "GRU", destination: "LIS", departDate: "2027-03-12", returnDate: null, cabin: "economy" },
    legs: [
      {
        leg: "ida",
        origin: "GRU",
        destination: "LIS",
        date: "2027-03-12",
        results: [
          {
            key: "cash:1",
            sourceId: "travelpayouts",
            kind: "cash",
            origin: "GRU",
            destination: "LIS",
            departDate: "2027-03-12",
            departAt: "2027-03-12T15:00:00-03:00",
            arriveAt: null,
            returnDate: null,
            returnAt: null,
            carrier: "TP",
            flightNumbers: "TP88",
            stops: 0,
            durationMin: 575,
            returnStops: null,
            returnDurationMin: null,
            cabin: "economy",
            program: null,
            cashAmount: 2500,
            cashCurrency: "BRL",
            miles: null,
            taxesAmount: null,
            taxesCurrency: null,
            seller: "Kiwi.com",
            availability: "nao_confirmada",
            deepLink: "https://example.com",
            observedAt: NOW.toISOString(),
            recent: true,
            opportunity: false,
            leg: "ida",
            carrierName: "TAP Air Portugal",
            programName: null,
            brl: { amount: 2500, fx: null },
            taxesBrl: null,
            valuePerThousand: null,
          },
        ],
        nearby: [],
        calendar: { month: "2027-03", days: [] },
      },
    ],
    trips: [],
    modalities: [
      { id: "cash", kind: "cash", label: "Dinheiro", status: "com_resultados", detail: "1 oferta", updatedAt: NOW.toISOString() },
      { id: "smiles", kind: "award", label: "Smiles (GOL)", status: "sem_fonte", detail: "Sem fonte", updatedAt: null },
      { id: "aeroplan", kind: "award", label: "Air Canada Aeroplan", status: "sem_fonte", detail: "Sem fonte", updatedAt: null },
    ],
    onDemand: true,
    generatedAt: NOW.toISOString(),
  };
}

function makeAwardSnapshot(fare: NormalizedAwardFare, id = 1): SnapshotRecord {
  const engine = new DealScoringEngine(() => NOW);
  return {
    id: String(id),
    routeId: "route-1",
    fingerprint: `fp-${id}`,
    fare,
    scoring: engine.evaluate({ fare }),
    expiresAt: "2026-12-01T12:00:00Z",
  };
}

describe("mergeMonitoringAwardsIntoSearch", () => {
  const liveCaps: ProviderCapabilities = {
    mode: "live",
    awardLive: true,
    premiumCashLive: false,
    economyCashLive: true,
    activeAwardProvider: "composite_award",
    activeCashProviders: ["travelpayouts"],
  };

  it("merges real cached award snapshots into SearchResponse trips, legs, and modalities", () => {
    const fare: NormalizedAwardFare = {
      kind: "award",
      providerId: "seats_aero",
      sourceKey: "sa:1",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-12",
      cabin: "economy",
      program: "smiles",
      miles: 50000,
      taxes: { amount: 100, currency: "USD" },
      operatingCarriers: ["TP"],
      flightNumbers: ["TP88"],
      stops: 0,
      durationMin: 575,
      seatsAvailable: 2,
      availability: "cached",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
    };
    const fx = { USD: { sell: 5.0, quotedAt: NOW.toISOString(), sourceId: "bcb-ptax" as const } };
    const merged = mergeMonitoringAwardsIntoSearch(baseSearchResponse(), [makeAwardSnapshot(fare)], fx, liveCaps, NOW);

    expect(merged.trips).toHaveLength(1);
    expect(merged.trips[0]).toMatchObject({
      kind: "award",
      program: "smiles",
      totalMiles: 50000,
      taxesBrl: 500,
      availability: "nao_confirmada",
    });
    expect(merged.legs[0].results.some(r => r.kind === "award" && r.valuePerThousand === 40)).toBe(true);
    expect(merged.modalities.find(m => m.id === "smiles")?.status).toBe("com_resultados");
  });

  it("never leaks synthetic/mock snapshots into live search results", () => {
    const mockFare: NormalizedAwardFare = {
      kind: "award",
      providerId: "mock_award",
      sourceKey: "m:1",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-12",
      cabin: "economy",
      program: "smiles",
      miles: 30000,
      operatingCarriers: ["TP"],
      flightNumbers: [],
      availability: "mock",
      isSynthetic: true,
      observedAt: NOW.toISOString(),
    };
    const base = baseSearchResponse();
    const merged = mergeMonitoringAwardsIntoSearch(base, [makeAwardSnapshot(mockFare)], {}, liveCaps, NOW);
    expect(merged.trips).toHaveLength(0);
    expect(merged.modalities.find(m => m.id === "smiles")?.status).toBe("sem_fonte");
  });

  it("merges real cached cash snapshots from PostgreSQL into SearchResponse so /explorar and /busca stay aligned", () => {
    const cashFare: NormalizedCashFare = {
      kind: "cash",
      providerId: "travelpayouts",
      sourceKey: "tp:gru-lis-1",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-12",
      cabin: "economy",
      price: { amount: 2150, currency: "BRL" },
      operatingCarriers: ["TP"],
      flightNumbers: ["TP88"],
      stops: 0,
      durationMin: 575,
      availability: "cached",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
    };
    const base = baseSearchResponse();
    base.legs[0].results = [];
    base.modalities[0].status = "sem_resultados";
    const engine = new DealScoringEngine(() => NOW);
    const snap: SnapshotRecord = {
      id: "99",
      routeId: "route-cash",
      fingerprint: "fp-cash-99",
      fare: cashFare,
      scoring: engine.evaluate({ fare: cashFare }),
      expiresAt: "2026-12-02T12:00:00Z",
    };
    const cashOnlyCaps: ProviderCapabilities = { ...liveCaps, awardLive: false };
    const merged = mergeMonitoringAwardsIntoSearch(base, [snap], {}, cashOnlyCaps, NOW);
    expect(merged.trips).toHaveLength(1);
    expect(merged.trips[0]).toMatchObject({ kind: "cash", totalBrl: 2150, ticket: "so_ida" });
    expect(merged.modalities.find(m => m.id === "cash")?.status).toBe("com_resultados");
  });
});
