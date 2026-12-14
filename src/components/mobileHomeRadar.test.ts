import { describe, expect, it } from "vitest";
import type { ExploreResponse } from "@/core/contracts";
import { buildMobileRadarDeals, projectRadarMap } from "./mobileHomeRadar";

type Offer = ExploreResponse["items"][number];

function makeOffer(overrides: Partial<Offer> & { origin: string; destination: string; cashBrl: number; departDate?: string }): Offer {
  const { origin, destination, cashBrl, departDate = "2027-03-15", ...rest } = overrides;
  return {
    id: `${origin}-${destination}-${cashBrl}`,
    kind: "cash",
    providerId: "travelpayouts",
    origin,
    destination,
    departDate,
    cabin: "economy",
    isSynthetic: false,
    availability: "unconfirmed",
    operatingCarriers: ["LA"],
    flightNumbers: ["LA3000"],
    stops: 0,
    durationMin: 180,
    observedAt: "2026-12-08T10:00:00Z",
    priceHistory: [],
    pricing: { cashOriginal: { amount: cashBrl, currency: "BRL" }, cashBrl, fxRateUsed: null, fxQuotedAt: null },
    cpm: {
      achievedBrl: null,
      referenceCostBrl: null,
      awardEffectiveCostBrl: null,
      savingsBrl: null,
      savingsPct: null,
      verdict: "CASH",
      reason: "CASH_HISTORY",
      verdictLabelPtBr: "VALE DINHEIRO",
    },
    dealScore: {
      total: 68,
      label: "Bom Negócio",
      breakdown: { cpm: 0, historical: 40, quality: 18, availability: 10, penalties: 0 },
    },
    warnings: [],
    ...rest,
  };
}

describe("mobileHomeRadar (D + F)", () => {
  it("deduplicates by destination, keeps cheapest valid cash deal per city, and computes honest break-even miles", () => {
    const items: Offer[] = [
      makeOffer({ origin: "GRU", destination: "REC", cashBrl: 620, departDate: "2027-01-20" }),
      makeOffer({ origin: "GRU", destination: "REC", cashBrl: 437, departDate: "2027-01-12" }),
      makeOffer({ origin: "GRU", destination: "LIS", cashBrl: 2150, departDate: "2027-03-18" }),
      makeOffer({ origin: "GRU", destination: "SCL", cashBrl: 980, departDate: "2027-04-04" }),
      makeOffer({ origin: "GRU", destination: "MIA", cashBrl: 2490, departDate: "2027-05-09" }),
      makeOffer({ origin: "GRU", destination: "REC", cashBrl: 199, departDate: "2026-11-01" }), // past date ignored
    ];

    const deals = buildMobileRadarDeals(items, "GRU", "2026-12-08", 4);
    expect(deals).toHaveLength(4);
    expect(deals[0]).toMatchObject({
      origin: "GRU",
      destination: "REC",
      cashBrl: 437,
      departDate: "2027-01-12",
      href: "/busca?de=GRU&para=REC&ida=2027-01-12&cabine=economy",
    });
    expect(deals[0].breakEvenMiles).toBeGreaterThan(0);
    expect(deals[0].breakEvenLabel).toMatch(/milhas/);
    expect(new Set(deals.map((d) => d.destination)).size).toBe(4);
  });

  it("projects real airport coordinates with non-overlapping price pin positions and valid curved SVG arcs", () => {
    const items: Offer[] = [
      makeOffer({ origin: "GRU", destination: "REC", cashBrl: 437 }),
      makeOffer({ origin: "GRU", destination: "SSA", cashBrl: 490 }),
      makeOffer({ origin: "GRU", destination: "LIS", cashBrl: 2150 }),
      makeOffer({ origin: "GRU", destination: "MIA", cashBrl: 2490 }),
      makeOffer({ origin: "GRU", destination: "SCL", cashBrl: 980 }),
    ];

    const deals = buildMobileRadarDeals(items, "GRU", "2026-12-08", 5);
    const map = projectRadarMap("GRU", deals, 340, 270);

    expect(map.hub).not.toBeNull();
    expect(map.hub?.code).toBe("GRU");
    expect(map.pins.length).toBeGreaterThanOrEqual(4);
    for (const pin of map.pins) {
      expect(pin.arcPath).toMatch(/^M\s+[\d.]+\s+[\d.]+\s+Q\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+[\d.]+$/);
      expect(pin.labelX).toBeGreaterThanOrEqual(44);
      expect(pin.labelX).toBeLessThanOrEqual(296);
      expect(pin.labelY).toBeGreaterThanOrEqual(20);
      expect(pin.labelY).toBeLessThanOrEqual(250);
    }

    // Verify no two rendered label pills overlap
    for (let i = 0; i < map.pins.length; i++) {
      for (let j = i + 1; j < map.pins.length; j++) {
        const dx = Math.abs(map.pins[i].labelX - map.pins[j].labelX);
        const dy = Math.abs(map.pins[i].labelY - map.pins[j].labelY);
        expect(dx >= 123.9 || dy >= 47.9).toBe(true);
      }
    }
  });
});

it("preserva volta, cabine e usa o mesmo teto líquido da Home com o custo salvo", () => {
  const item = makeOffer({ origin: "GRU", destination: "FLN", cashBrl: 136 });
  const [one] = buildMobileRadarDeals([item], "GRU", "2026-12-08");
  expect(one.breakEvenMiles).toBe(3240);
  const [round] = buildMobileRadarDeals([{ ...item, returnDate: "2027-03-22", cabin: "business" }], "GRU", "2026-12-08", 5, 30);
  expect(round.breakEvenMiles).toBe(866);
  expect(round.href).toContain("volta=2027-03-22&cabine=business");
});
