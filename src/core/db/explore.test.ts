import { describe, expect, it } from "vitest";
import { exploreCached } from "./explore";
import { MemoryMonitoringRepository } from "./memoryRepo";
import { LIVE_CASH_ROUTES } from "./runtime";
import type { ProviderCapabilities } from "../contracts";

const LIVE_CASH_ONLY_CAPS: ProviderCapabilities = {
  mode: "live",
  awardLive: false,
  premiumCashLive: false,
  economyCashLive: true,
  activeAwardProvider: null,
  activeCashProviders: ["travelpayouts"],
};

describe("exploreCached & curated LIVE_CASH_ROUTES (Sprint B1)", () => {
  it("reports fresh cache status when live cash is healthy and award is unconfigured", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const repo = new MemoryMonitoringRepository();
    const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], now);
    const [claim] = await repo.claimRoutes([route.id], "test-worker", now);
    await repo.finish(claim, {
      snapshots: [],
      invalidate: [],
      updates: {
        cash: {
          providerId: "travelpayouts",
          status: "NO_RESULTS",
          fetchedAt: now.toISOString(),
          nextRefreshAt: new Date(now.getTime() + 4 * 3600_000).toISOString(),
          nextDate: null,
          consecutiveFailures: 0,
        },
        award: {
          providerId: "award_unconfigured",
          status: "PROVIDER_ERROR",
          fetchedAt: "2026-12-01T12:00:00.000Z",
          nextRefreshAt: "2026-12-01T13:00:00.000Z",
          nextDate: null,
          consecutiveFailures: 0,
        },
      },
    }, now);

    const response = await exploreCached(
      repo,
      false,
      { mode: "both", limit: 20 },
      now,
      false,
      LIVE_CASH_ONLY_CAPS,
    );

    expect(response.cache.status).toBe("fresh");
    expect(response.cache.providerStatus).not.toBe("PROVIDER_ERROR");
    expect(response.cache.nextRefreshAt).toBe(new Date(now.getTime() + 4 * 3600_000).toISOString());
  });

  it("does not poison global /api/explore status when 1 isolated route fails while others are OK (A1)", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const repo = new MemoryMonitoringRepository();
    const routes = await repo.ensureRoutes(
      [
        { origin: "GRU", destination: "REC", cabin: "economy" },
        { origin: "GRU", destination: "SSA", cabin: "economy" },
        { origin: "GRU", destination: "MIA", cabin: "economy" },
      ],
      now,
    );
    const claims = await repo.claimRoutes(routes.map(r => r.id), "test-worker", now);
    const nextAt = new Date(now.getTime() + 4 * 3600_000).toISOString();

    for (const [idx, claim] of claims.entries()) {
      await repo.finish(claim, {
        snapshots: [],
        invalidate: [],
        updates: {
          cash: idx < 2
            ? {
                providerId: "travelpayouts",
                status: "OK",
                fetchedAt: now.toISOString(),
                nextRefreshAt: nextAt,
                nextDate: null,
                consecutiveFailures: 0,
              }
            : {
                providerId: "travelpayouts",
                status: "PROVIDER_ERROR",
                errorCode: "UPSTREAM_5XX",
                fetchedAt: now.toISOString(),
                nextRefreshAt: nextAt,
                nextDate: null,
                consecutiveFailures: 1,
              },
        },
      }, now);
    }

    const globalRes = await exploreCached(repo, false, { mode: "cash", limit: 20 }, now, false, LIVE_CASH_ONLY_CAPS);
    expect(globalRes.cache.providerStatus).toBe("OK");
    expect(globalRes.cache.status).toBe("fresh");
    expect(globalRes.cache.errorMessage).toBeUndefined();

    // Scoped directly to the failing route still surfaces PROVIDER_ERROR honestly
    const scopedRes = await exploreCached(
      repo,
      false,
      { mode: "cash", origins: ["GRU"], destinations: ["MIA"], limit: 20 },
      now,
      false,
      LIVE_CASH_ONLY_CAPS,
    );
    expect(scopedRes.cache.providerStatus).toBe("PROVIDER_ERROR");
    expect(scopedRes.cache.status).toBe("miss");
    expect(scopedRes.cache.errorMessage).toBe("Fonte temporariamente indisponível.");

    // When >=50% of queried routes fail (1 OK + 1 PROVIDER_ERROR), surface PROVIDER_ERROR
    const halfFailing = await exploreCached(
      repo,
      false,
      { mode: "cash", origins: ["GRU"], destinations: ["REC", "MIA"], limit: 20 },
      now,
      false,
      LIVE_CASH_ONLY_CAPS,
    );
    expect(halfFailing.cache.providerStatus).toBe("PROVIDER_ERROR");
  });

  it("curates ~30 Brazilian strategic corridors across GRU, GIG, BSB, CNF and REC without duplicates", () => {
    expect(LIVE_CASH_ROUTES.length).toBeGreaterThanOrEqual(28);
    expect(LIVE_CASH_ROUTES.length).toBeLessThanOrEqual(35);
    const hubs = new Set(LIVE_CASH_ROUTES.map(r => r.origin));
    for (const hub of ["GRU", "GIG", "BSB", "CNF", "REC"]) {
      expect(hubs.has(hub)).toBe(true);
    }
    const keys = LIVE_CASH_ROUTES.map(r => `${r.origin}-${r.destination}-${r.cabin}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
