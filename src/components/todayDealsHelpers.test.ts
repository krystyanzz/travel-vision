import { describe, expect, it } from "vitest";
import type { FareItem, NormalizedCashFare } from "@/core/contracts";
import { DealScoringEngine } from "@/core/cpm/engine";
import {
  pickTodayDeals,
  todayDealsEmptyMessage,
  todayDealsExploreHref,
  todayDealsSummary,
  TODAY_DEALS_FALLBACK_MAX_AGE_HOURS,
  TODAY_DEALS_MAX,
  TODAY_DEALS_MAX_AGE_HOURS,
} from "./todayDealsHelpers";

const TODAY = "2026-11-27";
const now = new Date(`${TODAY}T12:00:00Z`);
const engine = new DealScoringEngine(() => now);

const baseCashFare: NormalizedCashFare = {
  kind: "cash",
  providerId: "travelpayouts",
  sourceKey: "cash",
  origin: "GRU",
  destination: "LIS",
  departDate: "2027-03-10",
  cabin: "economy",
  price: { amount: 3200, currency: "BRL" },
  operatingCarriers: ["TP"],
  flightNumbers: ["TP88"],
  stops: 0,
  durationMin: 575,
  availability: "cached",
  isSynthetic: false,
  observedAt: now.toISOString(),
};

let nextId = 1;
function cash(overrides: Partial<FareItem> & { cashBrl?: number | null } = {}): FareItem {
  const { cashBrl = 3200, ...rest } = overrides;
  const scoring = engine.evaluate({ fare: baseCashFare });
  return {
    ...scoring,
    id: nextId++,
    kind: "cash",
    providerId: baseCashFare.providerId,
    isSynthetic: false,
    availability: "cached",
    origin: "GRU",
    destination: "LIS",
    departDate: "2027-03-10",
    cabin: "economy",
    operatingCarriers: ["TP"],
    flightNumbers: ["TP88"],
    stops: 0,
    durationMin: 575,
    observedAt: now.toISOString(),
    priceHistory: [],
    ...rest,
    pricing: { ...scoring.pricing, cashBrl },
  };
}

function award(overrides: Partial<FareItem> & { miles: number }): FareItem {
  const { miles, ...rest } = overrides;
  const base = cash(rest);
  return { ...base, kind: "award", program: "smiles", programName: "Smiles", pricing: { miles, taxesBrl: 450 } };
}

describe("pickTodayDeals", () => {
  it("keeps the cheapest cash fare per destination, sorted by price, capped at 6", () => {
    const items = [
      cash({ destination: "LIS", cashBrl: 3900 }),
      cash({ destination: "LIS", cashBrl: 3100, departDate: "2027-02-02" }),
      cash({ destination: "MIA", cashBrl: 2800 }),
      cash({ destination: "MAD", cashBrl: 4100 }),
      cash({ destination: "SSA", cashBrl: 650 }),
      cash({ destination: "REC", cashBrl: 720 }),
      cash({ destination: "FOR", cashBrl: 980 }),
      cash({ destination: "POA", cashBrl: 540 }),
    ];
    const cards = pickTodayDeals(items, { today: TODAY, now });
    expect(TODAY_DEALS_MAX).toBe(6);
    expect(cards).toHaveLength(6);
    expect(cards.map(c => c.destination)).toEqual(["POA", "SSA", "REC", "FOR", "MIA", "LIS"]);
    const lis = cards.find(c => c.destination === "LIS");
    expect(lis?.cashBrl).toBe(3100);
    expect(lis?.departDate).toBe("2027-02-02");
  });

  it("ignores past departures, fares without a cash price and other origins when one is remembered", () => {
    const items = [
      cash({ destination: "LIS", cashBrl: 900, departDate: "2026-11-26" }),
      cash({ destination: "MIA", cashBrl: 1200, origin: "GIG" }),
      award({ destination: "MAD", miles: 60000 }),
      cash({ destination: "REC", cashBrl: null }),
      cash({ destination: "FOR", cashBrl: 0 }),
      cash({ destination: "SSA", cashBrl: 700, departDate: TODAY }),
    ];
    expect(pickTodayDeals(items, { today: TODAY, now, origin: "GRU" }).map(c => c.destination)).toEqual(["SSA"]);
    expect(pickTodayDeals(items, { today: TODAY, now }).map(c => c.destination)).toEqual(["SSA", "MIA"]);
  });

  it("builds pt-BR labels for city, price, date and route", () => {
    const [card] = pickTodayDeals([cash({ destination: "LIS", cashBrl: 3150.4, departDate: "2027-03-10" })], { today: TODAY, now });
    expect(card).toMatchObject({
      city: "Lisboa",
      country: "Portugal",
      routeLabel: "GRU → LIS",
      cabinLabel: "Econômica",
      tripLabel: "só ida",
      href: "/busca?de=GRU&para=LIS&ida=2027-03-10&cabine=economy",
      isSynthetic: false,
    });
    expect(card.priceLabel.replace(/\s/g, " ")).toBe("R$ 3.150");
    expect(card.dateLabel).toBe("10 de mar 2027");

    const [sameYear] = pickTodayDeals(
      [cash({ destination: "SSA", departDate: "2026-12-05", returnDate: "2026-12-12" })],
      { today: TODAY, now },
    );
    expect(sameYear.dateLabel).toBe("05 de dez – 12 de dez");
    expect(sameYear.tripLabel).toBe("ida e volta");
    expect(sameYear.href).toContain("volta=" + sameYear.returnDate);
  });

  it("labels the miles reference as a typical range, like the Explorar card", () => {
    const [lis] = pickTodayDeals([cash({ destination: "LIS" })], { today: TODAY, now });
    expect(lis.milesLabel).toMatch(/^Em milhas: [\d.]+–[\d.]+ mi · .+ · faixa típica$/);

    // sem faixa cadastrada para o trecho: nada de número inventado
    const [ssa] = pickTodayDeals([cash({ origin: "VIX", destination: "SSA" })], { today: TODAY, now });
    expect(ssa.milesLabel).toBeNull();
  });

  it("separates cross-cabin references into upgradeLabel instead of mixing cabins in milesLabel", () => {
    // GRU → MAD só tem faixa de Executiva cadastrada (Iberia)
    const [mad] = pickTodayDeals([cash({ destination: "MAD", cabin: "economy" })], { today: TODAY, now });
    expect(mad.milesLabel).toBeNull();
    expect(mad.upgradeLabel).toMatch(/^Executiva em milhas: [\d.]+–[\d.]+ mi · Iberia.* · faixa típica$/);
  });

  it("shows a found award on the same route instead of the typical range", () => {
    const items = [cash({ destination: "LIS", cashBrl: 3200 }), award({ destination: "LIS", miles: 45000 })];
    const [lis] = pickTodayDeals(items, { today: TODAY, now });
    expect(lis.milesLabel).toBe("Em milhas: 45.000 milhas + taxas · Smiles");
  });

  it("ignores a found award from another date or trip type and falls back to the typical range", () => {
    const otherDay = [
      cash({ destination: "LIS", departDate: "2027-03-10" }),
      award({ destination: "LIS", departDate: "2027-02-02", miles: 45000 }),
    ];
    const [lis] = pickTodayDeals(otherDay, { today: TODAY, now });
    expect(lis.dateLabel).toBe("10 de mar 2027");
    expect(lis.milesLabel).not.toContain("45.000");
    expect(lis.milesLabel).toMatch(/· faixa típica$/);

    // só ida (resgate) contra ida e volta (tarifa) na mesma data de ida: não é a mesma viagem
    const otherTrip = [
      cash({ destination: "LIS", departDate: "2027-03-10", returnDate: "2027-03-20" }),
      award({ destination: "LIS", departDate: "2027-03-10", miles: 45000 }),
    ];
    const [roundTrip] = pickTodayDeals(otherTrip, { today: TODAY, now });
    expect(roundTrip.milesLabel).not.toContain("45.000");
  });

  it("marks the typical range as one-way when the card is a round trip", () => {
    const [lis] = pickTodayDeals([cash({ destination: "LIS", returnDate: "2027-03-20" })], { today: TODAY, now });
    expect(lis.tripLabel).toBe("ida e volta");
    expect(lis.milesLabel).toMatch(/· faixa típica \(só ida\)$/);
  });

  it("leaves out fares observed too long ago to be called today's deals", () => {
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
    const items = [
      cash({ destination: "LIS", cashBrl: 900, observedAt: hoursAgo(TODAY_DEALS_MAX_AGE_HOURS + 1) }),
      cash({ destination: "MIA", cashBrl: 1500, observedAt: hoursAgo(TODAY_DEALS_MAX_AGE_HOURS - 1) }),
      cash({ destination: "MAD", cashBrl: 800, observedAt: "not-a-date" }),
    ];
    expect(pickTodayDeals(items, { today: TODAY, now }).map(c => c.destination)).toEqual(["MIA"]);
  });

  it("falls back to recent fares up to 7 days when none fall within 48h, still dropping older snapshots", () => {
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
    const items = [
      cash({ destination: "LIS", cashBrl: 2900, observedAt: hoursAgo(TODAY_DEALS_MAX_AGE_HOURS + 12) }),
      cash({ destination: "MAD", cashBrl: 2500, observedAt: hoursAgo(TODAY_DEALS_FALLBACK_MAX_AGE_HOURS + 1) }),
      cash({ destination: "MIA", cashBrl: 2100, observedAt: "not-a-date" }),
    ];
    expect(pickTodayDeals(items, { today: TODAY, now }).map(c => c.destination)).toEqual(["LIS"]);
  });

  it("flags demo data so the card can say so", () => {
    const [card] = pickTodayDeals([cash({ isSynthetic: true, availability: "mock" })], { today: TODAY, now });
    expect(card.isSynthetic).toBe(true);
  });
});

describe("today deals copy", () => {
  it("explains the empty state with the remembered origin", () => {
    expect(todayDealsEmptyMessage("VIX")).toBe("Ainda sem ofertas saindo de Vitória (VIX) — veja o Explorar.");
    expect(todayDealsEmptyMessage(null)).toBe("Ainda sem ofertas por aqui — veja o Explorar.");
  });

  it("summarizes the loaded cards for screen readers", () => {
    expect(todayDealsSummary(0)).toBe("Nenhuma oferta encontrada.");
    expect(todayDealsSummary(1)).toBe("1 oferta carregada.");
    expect(todayDealsSummary(6)).toBe("6 ofertas carregadas.");
  });

  it("links to the Explorar filtered by the remembered origin", () => {
    expect(todayDealsExploreHref("VIX")).toBe("/explorar?origins=VIX");
    expect(todayDealsExploreHref(null)).toBe("/explorar");
  });
});
