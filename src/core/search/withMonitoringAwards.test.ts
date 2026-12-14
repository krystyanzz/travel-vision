import { describe, expect, it } from "vitest";
import type { NormalizedCashFare } from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { openStore } from "../robots/store";
import { searchWithMonitoringAwards } from "./withMonitoringAwards";

const NOW = new Date("2026-12-07T12:00:00Z");

describe("searchWithMonitoringAwards round-trip (E1)", () => {
  it("loads outbound and return routes from MonitoringRepository and builds a two-ticket round trip", async () => {
    const repo = new MemoryMonitoringRepository();
    const routes = await repo.ensureRoutes(
      [
        { origin: "GRU", destination: "REC", cabin: "economy" },
        { origin: "REC", destination: "GRU", cabin: "economy" },
      ],
      NOW,
    );
    const engine = new DealScoringEngine(() => NOW);
    const outFare: NormalizedCashFare = {
      kind: "cash",
      providerId: "travelpayouts",
      sourceKey: "tp:gru-rec",
      origin: "GRU",
      destination: "REC",
      departDate: "2027-01-01",
      cabin: "economy",
      price: { amount: 1035, currency: "BRL" },
      operatingCarriers: ["G3"],
      flightNumbers: ["G31520"],
      stops: 0,
      durationMin: 190,
      deepLink: "https://www.aviasales.com/out",
      availability: "unconfirmed",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
    };
    const backFare: NormalizedCashFare = {
      kind: "cash",
      providerId: "travelpayouts",
      sourceKey: "tp:rec-gru",
      origin: "REC",
      destination: "GRU",
      departDate: "2027-01-03",
      cabin: "economy",
      price: { amount: 2359, currency: "BRL" },
      operatingCarriers: ["LA"],
      flightNumbers: ["LA3401"],
      stops: 0,
      durationMin: 200,
      deepLink: "https://www.aviasales.com/back",
      availability: "unconfirmed",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
    };

    const [outClaim, backClaim] = await repo.claimRoutes(
      routes.map((r) => r.id),
      "test-worker",
      NOW,
    );
    await repo.finish(
      outClaim,
      {
        snapshots: [
          {
            routeId: outClaim.id,
            fingerprint: "fp-out",
            fare: outFare,
            scoring: engine.evaluate({ fare: outFare }),
            expiresAt: "2026-12-08T12:00:00Z",
          },
        ],
        invalidate: [],
        updates: {},
      },
      NOW,
    );
    await repo.finish(
      backClaim,
      {
        snapshots: [
          {
            routeId: backClaim.id,
            fingerprint: "fp-back",
            fare: backFare,
            scoring: engine.evaluate({ fare: backFare }),
            expiresAt: "2026-12-08T12:00:00Z",
          },
        ],
        invalidate: [],
        updates: {},
      },
      NOW,
    );

    const result = await searchWithMonitoringAwards(
      openStore(":memory:"),
      {
        origin: "GRU",
        destination: "REC",
        departDate: "2027-01-01",
        returnDate: "2027-01-03",
        cabin: "economy",
      },
      { repo, now: NOW },
    );

    expect(result.trips).toHaveLength(1);
    expect(result.trips[0]).toMatchObject({
      kind: "cash",
      ticket: "dois_bilhetes",
      totalBrl: 3394,
    });
    expect(result.trips[0].offers).toHaveLength(2);
  });
});

it("sinaliza cobertura parcial em vez de confundir falha do monitor com busca vazia", async () => {
  const repo = new MemoryMonitoringRepository();
  repo.routeStates = async () => { throw new Error("monitor indisponível"); };
  const store = openStore(":memory:");
  const result = await searchWithMonitoringAwards(store, {
    origin: "GRU", destination: "EZE", departDate: "2027-02-10", returnDate: null, cabin: "economy",
  }, { repo, now: NOW });
  expect(result.coverageWarning).toContain("Cobertura parcial");
});
