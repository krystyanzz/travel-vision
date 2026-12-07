import { describe, expect, it } from "vitest";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import type { SnapshotWrite } from "../db/repository";
import { openStore } from "../robots/store";
import { parse } from "./parse";
import { buildReply } from "./reply";

function cashSnap(routeId: string, origin: string, destination: string, departDate: string, amount: number, cabin: "economy" | "business" = "economy"): SnapshotWrite {
  return {
    routeId,
    fingerprint: `fp-${origin}-${destination}-${departDate}-${cabin}-${amount}`,
    fare: {
      kind: "cash",
      providerId: "travelpayouts",
      origin,
      destination,
      departDate,
      cabin,
      operatingCarriers: ["LA"],
      flightNumbers: ["LA300"],
      stops: 0,
      durationMin: 190,
      price: { amount, currency: "BRL" },
      availability: "cached",
      isSynthetic: false,
      observedAt: "2026-12-07T12:00:00.000Z",
      sourceKey: `tp-${origin}-${destination}-${departDate}-${cabin}`,
    },
    scoring: {
      pricing: {
        cashOriginal: { amount, currency: "BRL" },
        cashBrl: amount,
        miles: undefined,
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
        reason: "CASH_HISTORY",
      },
      dealScore: {
        total: 74,
        label: "Bom Negócio",
        breakdown: { cpm: 0, historical: 0, quality: 48, availability: 26, penalties: 0 },
      },
      warnings: [],
    },
    expiresAt: "2026-12-08T12:00:00.000Z",
  };
}

describe("Assistant Neon Monitoring Bridge (Sprint B3)", () => {
  const now = () => new Date("2026-12-07T12:00:00Z");

  it("answers date-window, flex and exact-date queries from Neon snapshots even with an empty SQLite store", async () => {
    const store = openStore(":memory:");
    const repo = new MemoryMonitoringRepository();
    const [rOut, rBack, rLis] = await repo.ensureRoutes(
      [
        { origin: "GRU", destination: "REC", cabin: "economy" },
        { origin: "REC", destination: "GRU", cabin: "economy" },
        { origin: "GRU", destination: "LIS", cabin: "economy" },
      ],
      now(),
    );
    const [cOut, cBack, cLis] = await repo.claimRoutes([rOut.id, rBack.id, rLis.id], "seed", now());
    await repo.finish(cOut, { snapshots: [cashSnap(rOut.id, "GRU", "REC", "2027-01-10", 480)], invalidate: [], updates: {} }, now());
    await repo.finish(cBack, { snapshots: [cashSnap(rBack.id, "REC", "GRU", "2027-01-17", 460)], invalidate: [], updates: {} }, now());
    await repo.finish(cLis, { snapshots: [cashSnap(rLis.id, "GRU", "LIS", "2027-01-15", 2650)], invalidate: [], updates: {} }, now());

    const monitoring = { repo, synthetic: false };

    // 1. Date-window query ("Recife em janeiro de 2027")
    const pWindow = parse("passagem pra Recife em janeiro de 2027", { today: now(), home: "GRU" });
    const rWindow = await buildReply(store, pWindow, { now, monitoring });
    expect(rWindow.cards.length).toBeGreaterThan(0);
    expect(rWindow.text).toContain("480");

    // 2. Flex query ("1 semana em Recife em janeiro de 2027")
    const pFlex = parse("1 semana em Recife em janeiro de 2027", { today: now(), home: "GRU" });
    const rFlex = await buildReply(store, pFlex, { now, monitoring });
    expect(rFlex.cards.length).toBeGreaterThan(0);
    expect(rFlex.text).toContain("940");

    // 3. Exact-date query ("Guarulhos pra Lisboa dia 15/01/2027")
    const pExact = parse("Guarulhos pra Lisboa dia 15/01/2027", { today: now(), home: "GRU" });
    const rExact = await buildReply(store, pExact, { now, monitoring });
    expect(rExact.cards.length).toBeGreaterThan(0);
    expect(rExact.text).toContain("2.650");
  });
});
