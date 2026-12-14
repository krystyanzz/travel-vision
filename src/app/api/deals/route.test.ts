import { describe, expect, it } from "vitest";
import type { NormalizedCashFare, ProviderCapabilities } from "../../../core/contracts";
import { DealScoringEngine } from "../../../core/cpm/engine";
import { MemoryMonitoringRepository } from "../../../core/db/memoryRepo";
import { exploreWithDefaultDealFallback } from "../explore/handler";

const NOW = new Date("2026-12-07T12:00:00Z");
const LIVE_CASH_CAPS: ProviderCapabilities = {
  mode: "live",
  awardLive: false,
  premiumCashLive: false,
  economyCashLive: true,
  activeAwardProvider: null,
  activeCashProviders: ["travelpayouts"],
};

describe("/api/deals fallback when history P50 is not yet accumulated (A1)", () => {
  it("falls back to best available offers when default minDealScore=70 returns empty, but respects explicit minDealScore", async () => {
    const repo = new MemoryMonitoringRepository();
    const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "REC", cabin: "economy" }], NOW);
    const [claim] = await repo.claimRoutes([route.id], "test-worker", NOW);
    const engine = new DealScoringEngine(() => NOW);
    const fare: NormalizedCashFare = {
      kind: "cash",
      providerId: "travelpayouts",
      sourceKey: "tp:gru-rec-1",
      origin: "GRU",
      destination: "REC",
      departDate: "2027-01-15",
      cabin: "economy",
      price: { amount: 420, currency: "BRL" },
      operatingCarriers: ["G3"],
      flightNumbers: ["G31520"],
      stops: 0,
      durationMin: 190,
      availability: "unconfirmed",
      isSynthetic: false,
      observedAt: NOW.toISOString(),
    };
    const scoring = engine.evaluate({ fare });
    expect(scoring.dealScore.total).toBeLessThan(70);

    await repo.finish(claim, {
      snapshots: [{
        routeId: route.id,
        fingerprint: "fp-1",
        fare,
        scoring,
        expiresAt: "2026-12-08T12:00:00Z",
      }, {
        routeId: route.id, fingerprint: "fp-2", scoring,
        fare: { ...fare, sourceKey: "tp:gru-rec-2", departDate: "2027-01-16" },
        expiresAt: "2026-12-08T12:00:00Z",
      }],
      invalidate: [],
      updates: {
        cash: {
          providerId: "travelpayouts",
          status: "OK",
          fetchedAt: NOW.toISOString(),
          nextRefreshAt: "2026-12-07T16:00:00Z",
          nextDate: null,
          consecutiveFailures: 0,
        },
      },
    }, NOW);

    const defaulted = await exploreWithDefaultDealFallback(
      repo,
      false,
      { mode: "both", limit: 1, minDealScore: 70 },
      NOW,
      false,
      LIVE_CASH_CAPS,
      true,
    );
    expect(defaulted.items).toHaveLength(1);
    expect(defaulted.items[0].pricing.cashBrl).toBe(420);
    expect(defaulted.query.minDealScore).toBeUndefined();
    expect(defaulted.pagination.hasMore).toBe(true);
    expect(defaulted.minimumRelaxed).toBe(true);
    expect(defaulted.pagination.nextCursor).toBeTruthy();
    const second = await exploreWithDefaultDealFallback(repo, false,
      { mode: "both", limit: 1, minDealScore: 70, cursor: defaulted.pagination.nextCursor! },
      NOW, false, LIVE_CASH_CAPS, true);
    expect(second.items).toHaveLength(1);
    expect(second.items[0].id).not.toBe(defaulted.items[0].id);

    // Explicit ?minDealScore=70 must NOT fall back
    const explicit = await exploreWithDefaultDealFallback(
      repo,
      false,
      { mode: "both", limit: 1, minDealScore: 70 },
      NOW,
      false,
      LIVE_CASH_CAPS,
      false,
    );
    expect(explicit.items).toHaveLength(0);
  });
});
