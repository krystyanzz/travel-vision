import { describe, expect, it } from "vitest";
import {
  awardProgramPartnersResponseSchema,
  awardSearchQuerySchema,
  awardSearchResponseSchema,
  type NormalizedAwardFare,
  type NormalizedCashFare,
  type ProviderCapabilities,
} from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import {
  awardRegionForIata,
  computeTransferPathsForMiles,
  estimateAwardCharts,
  getProgramPartnersGraph,
  greatCircleMiles,
  listAwardPrograms,
  MemoryCommunityReportsStore,
  searchAwardsV2,
  submitCommunityReport,
} from "./index";
import { GET as getPrograms } from "../../app/api/v2/awards/programs/route";
import { GET as getProgramPartners } from "../../app/api/v2/awards/programs/[id]/partners/route";

const NOW = new Date("2026-12-09T15:00:00Z");

const LIVE_CASH_ONLY: ProviderCapabilities = {
  mode: "live",
  awardLive: false,
  premiumCashLive: true,
  economyCashLive: true,
  activeAwardProvider: null,
  activeCashProviders: ["travelpayouts"],
};

const LIVE_WITH_AWARDS: ProviderCapabilities = {
  mode: "live",
  awardLive: true,
  premiumCashLive: true,
  economyCashLive: true,
  activeAwardProvider: "economilha",
  activeCashProviders: ["travelpayouts"],
};

describe("Travel Vision Award API — geo & charts", () => {
  it("calcula distância great-circle realista e regiões corretas", () => {
    const gruLis = greatCircleMiles("GRU", "LIS");
    const gruMia = greatCircleMiles("GRU", "MIA");
    expect(gruLis).not.toBeNull();
    expect(gruLis!).toBeGreaterThan(4_850);
    expect(gruLis!).toBeLessThan(5_050);
    expect(gruMia!).toBeGreaterThan(4_000);
    expect(gruMia!).toBeLessThan(4_200);

    expect(awardRegionForIata("GRU")).toBe("south_america");
    expect(awardRegionForIata("SAO")).toBe("south_america");
    expect(awardRegionForIata("LIS")).toBe("europe");
    expect(awardRegionForIata("MIA")).toBe("north_america");
    expect(awardRegionForIata("HND")).toBe("asia_oceania");
  });

  it("gera estimativas auditadas apenas para os 4 programas de tabela e nunca para dinâmicos BR", () => {
    const estimates = estimateAwardCharts({
      distanceMiles: 4_930,
      originRegion: "south_america",
      destinationRegion: "europe",
      cabin: "business",
    });

    const ids = estimates.map((e) => e.program);
    expect(ids).toEqual(["avios", "aeroplan", "tap", "aadvantage"]);

    const avios = estimates.find((e) => e.program === "avios")!;
    expect(avios.miles).toBe(42_500);
    expect(avios.milesRange).toEqual({ min: 42_500, max: 64_000 });
    expect(avios.sourceUrl).toMatch(/^https:\/\//);

    const aeroplan = estimates.find((e) => e.program === "aeroplan")!;
    expect(aeroplan.miles).toBe(70_000);

    // Pedindo apenas programas dinâmicos BR, o motor de tabela retorna vazio (honestidade).
    const dynamicOnly = estimateAwardCharts({
      distanceMiles: 4_930,
      originRegion: "south_america",
      destinationRegion: "europe",
      cabin: "economy",
      programs: ["smiles", "latam_pass", "azul_fidelidade"],
    });
    expect(dynamicOnly).toHaveLength(0);
  });
});

describe("Travel Vision Award API — Partner Award Graph", () => {
  it("calcula pontos de banco corretos e respeita encerramento Livelo → TAP", () => {
    const aviosPaths = computeTransferPathsForMiles("avios", 21_250);
    expect(aviosPaths.map((p) => p.bankId)).toEqual(["esfera", "livelo"]);
    // Esfera 2:1 → 42.500 pts; Livelo 3,5:1 → 74.375 pts
    expect(aviosPaths[0].pointsRequired).toBe(42_500);
    expect(aviosPaths[1].pointsRequired).toBe(74_375);

    const tapPaths = computeTransferPathsForMiles("tap", 50_000);
    expect(tapPaths.map((p) => p.bankId)).not.toContain("livelo");
    expect(tapPaths.some((p) => p.bankId === "c6_atomos" && p.pointsRequired === 50_000)).toBe(true);
  });

  it("normaliza aliases legados e separa parceiras disputadas em getProgramPartnersGraph", () => {
    const graph = getProgramPartnersGraph("latampass", NOW);
    expect(graph).not.toBeNull();
    expect(awardProgramPartnersResponseSchema.safeParse(graph).success).toBe(true);
    expect(graph!.program.id).toBe("latam_pass");
    expect(graph!.program.pricingModel).toBe("dynamic");
    expect(graph!.transferBanks.length).toBeGreaterThanOrEqual(4);
    expect(graph!.disputedPartners.some((p) => p.airline === "AS")).toBe(true);
    expect(graph!.operatingPartners.some((p) => p.airline === "AS")).toBe(false);
  });

  it("lista catálogo de programas com modelos de precificação e bancos transferíveis", () => {
    const list = listAwardPrograms();
    const avios = list.find((p) => p.id === "avios");
    expect(avios?.pricingModel).toBe("chart_distance");
    expect(avios?.transferableFromBanks).toContain("livelo");
    expect(avios?.transferableFromBanks).toContain("esfera");
  });
});

describe("Travel Vision Award API — searchAwardsV2 & 5-tier evidence", () => {
  it("retorna estimativas auditadas + programas dinâmicos descobertos sem inventar assento", async () => {
    const query = awardSearchQuerySchema.parse({
      origin: "SAO",
      destination: "LIS",
      cabin: "economy",
    });

    const response = await searchAwardsV2(query, {
      capabilities: LIVE_CASH_ONLY,
      now: NOW,
    });

    expect(awardSearchResponseSchema.safeParse(response).success).toBe(true);
    expect(response.query.origin).toBe("GRU");
    expect(response.query.resolvedOrigins).toEqual(["GRU", "CGH", "VCP"]);
    expect(response.coverage.liveObservationsCount).toBe(0);
    expect(response.coverage.chartEstimatesCount).toBe(4);
    expect(response.coverage.dynamicProgramsUncovered).toEqual(["smiles", "latam_pass", "azul_fidelidade"]);
    for (const item of response.items) {
      expect(item.evidence.level).toBe("chart_estimate");
      expect(item.evidence.seatGuaranteed).toBe(false);
      expect(item.cpmReference.verdict).toBeNull();
      expect(item.warnings).toContain("CHART_ESTIMATE_ONLY");
    }
  });

  it("filtra corretamente por banco transferível (ex.: bank=livelo)", async () => {
    const query = awardSearchQuerySchema.parse({
      origin: "GRU",
      destination: "MAD",
      cabin: "business",
      bank: "livelo",
    });

    const response = await searchAwardsV2(query, {
      capabilities: LIVE_CASH_ONLY,
      now: NOW,
    });

    // Dos 4 programas de tabela, apenas Avios recebe pontos da Livelo hoje
    expect(response.items.map((i) => i.program)).toEqual(["avios"]);
    expect(response.items[0].transferPaths).toHaveLength(1);
    expect(response.items[0].transferPaths[0].bankId).toBe("livelo");
  });

  it("prioriza evidências confirmed > cached > chart_estimate e usa cash baseline da mesma cabine", async () => {
    const repo = new MemoryMonitoringRepository();
    const engine = new DealScoringEngine(() => NOW);
    const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], NOW);
    const [claim] = await repo.claim(1, "test-worker", NOW);

    const cashFare: NormalizedCashFare = {
      kind: "cash",
      providerId: "google_flights_serpapi",
      sourceKey: "cash-1",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-20",
      cabin: "business",
      operatingCarriers: ["TP"],
      flightNumbers: ["TP88"],
      stops: 0,
      durationMin: 600,
      availability: "confirmed",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
      price: { amount: 14_500, currency: "BRL" },
    };

    const confirmedAward: NormalizedAwardFare = {
      kind: "award",
      providerId: "economilha",
      sourceKey: "aw-confirmed",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-20",
      cabin: "business",
      operatingCarriers: ["TP"],
      flightNumbers: ["TP88"],
      stops: 0,
      seatsAvailable: 2,
      availability: "confirmed",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
      program: "smiles",
      miles: 180_000,
      taxes: { amount: 420, currency: "BRL" },
      deepLink: "https://www.smiles.com.br",
    };

    const cachedAward: NormalizedAwardFare = {
      ...confirmedAward,
      sourceKey: "aw-cached",
      program: "tap",
      miles: 100_000,
      availability: "cached",
      deepLink: "https://www.flytap.com",
    };

    await repo.finish(
      claim,
      {
        snapshots: [
          {
            routeId: route.id,
            fingerprint: "cash-biz",
            fare: cashFare,
            scoring: engine.evaluate({ fare: cashFare }),
            expiresAt: "2026-12-10T15:00:00Z",
          },
          {
            routeId: route.id,
            fingerprint: "aw-conf",
            fare: confirmedAward,
            scoring: engine.evaluate({ fare: confirmedAward, cash: cashFare }),
            comparison: cashFare,
            expiresAt: "2026-12-10T15:00:00Z",
          },
          {
            routeId: route.id,
            fingerprint: "aw-cach",
            fare: cachedAward,
            scoring: engine.evaluate({ fare: cachedAward, cash: cashFare }),
            comparison: cashFare,
            expiresAt: "2026-12-10T15:00:00Z",
          },
        ],
        updates: {},
        invalidate: [],
      },
      NOW,
    );

    const query = awardSearchQuerySchema.parse({
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-20",
      cabin: "business",
    });

    const response = await searchAwardsV2(query, {
      repo,
      capabilities: LIVE_WITH_AWARDS,
      now: NOW,
    });

    expect(awardSearchResponseSchema.safeParse(response).success).toBe(true);
    expect(response.coverage.liveObservationsCount).toBe(2);
    expect(response.coverage.cashBaselineBrl).toBe(14_500);
    // Smiles teve observação real, então sai de dynamicProgramsUncovered
    expect(response.coverage.dynamicProgramsUncovered).toEqual(["latam_pass", "azul_fidelidade"]);

    // Ordem estrita de precedência: confirmed (smiles) -> cached (tap) -> chart_estimate (avios, aeroplan, ...)
    expect(response.items[0].evidence.level).toBe("confirmed");
    expect(response.items[0].program).toBe("smiles");
    expect(response.items[0].cpmReference.verdict).toBe("MILES");
    expect(response.items[1].evidence.level).toBe("cached");
    expect(response.items[1].program).toBe("tap");
    expect(response.items[2].evidence.level).toBe("chart_estimate");
  });

  it("integra relatos comunitários (community_report) acima de chart_estimate em searchAwardsV2", async () => {
    const communityStore = new MemoryCommunityReportsStore();
    await submitCommunityReport(
      {
        origin: "GRU",
        destination: "LIS",
        departDate: "2027-03-20",
        cabin: "economy",
        program: "smiles",
        miles: 55_000,
        taxesBrl: 290,
      },
      { store: communityStore, clientFingerprint: "198.51.100.10", secret: "test-secret", now: NOW },
    );

    const query = awardSearchQuerySchema.parse({
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-20",
      cabin: "economy",
    });

    const response = await searchAwardsV2(query, {
      communityStore,
      capabilities: LIVE_CASH_ONLY,
      now: NOW,
    });

    expect(awardSearchResponseSchema.safeParse(response).success).toBe(true);
    expect(response.items[0].evidence.level).toBe("community_report");
    expect(response.items[0].program).toBe("smiles");
    expect(response.items[0].miles).toBe(55_000);
    expect(response.items[1].evidence.level).toBe("chart_estimate");
    expect(response.items[1].cpmReference.impliedCpmBrl).toBeNull();
  });

  it("não gera estimativa de 1 milha quando origem e destino resolvem para o mesmo aeroporto (SAO → GRU)", async () => {
    expect(greatCircleMiles("SAO", "GRU")).toBeNull();
    const query = awardSearchQuerySchema.parse({
      origin: "SAO",
      destination: "GRU",
      cabin: "economy",
    });
    const response = await searchAwardsV2(query, { capabilities: LIVE_CASH_ONLY, now: NOW });
    expect(response.query.distanceMiles).toBeNull();
    expect(response.items).toHaveLength(0);
  });
});

describe("Route Handlers /api/v2/awards/programs*", () => {
  it("retorna catálogo de programas e grafo de parceiros por ID (incluindo 404)", async () => {
    const listRes = await getPrograms();
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { version: string; programs: Array<{ id: string }> };
    expect(listJson.version).toBe("v2");
    expect(listJson.programs.some((p) => p.id === "avios")).toBe(true);

    const partnerRes = await getProgramPartners(new Request("http://localhost/api/v2/awards/programs/avios/partners"), {
      params: Promise.resolve({ id: "avios" }),
    });
    expect(partnerRes.status).toBe(200);
    const partnerJson = await partnerRes.json();
    expect(awardProgramPartnersResponseSchema.safeParse(partnerJson).success).toBe(true);

    const notFound = await getProgramPartners(new Request("http://localhost/api/v2/awards/programs/desconhecido/partners"), {
      params: Promise.resolve({ id: "desconhecido" }),
    });
    expect(notFound.status).toBe(404);
  });
});
