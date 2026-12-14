import { describe, expect, it } from "vitest";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { DealScoringEngine } from "../cpm/engine";
import type { NormalizedAwardFare, NormalizedCashFare } from "../contracts";
import {
  authenticateApiKey,
  createMemoryApiClientStore,
  generateApiKey,
  hashApiKey,
} from "./auth";
import { expandLocations } from "./regions";
import { queryAvailability, queryCalendar, queryRoutes } from "./service";

const NOW = new Date("2026-12-01T12:00:00Z");

describe("API v1 — Auth, Rate Limit & Daily Quota", () => {
  it("authenticates valid Bearer and X-API-Key headers, tracks daily quota, and rejects invalid keys", async () => {
    const store = createMemoryApiClientStore();
    const { rawKey, keyPrefix, keyHash } = generateApiKey("tv_live_");
    expect(rawKey.startsWith("tv_live_")).toBe(true);
    expect(hashApiKey(rawKey)).toBe(keyHash);

    await store.insert({
      name: "Partner Test",
      keyPrefix,
      keyHash,
      plan: "pro",
      rpmLimit: 3,
      dailyLimit: 2,
      allowSynthetic: false,
      isActive: true,
    });

    const missing = await authenticateApiKey(null, store, NOW);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.status).toBe(401);
      expect(missing.code).toBe("UNAUTHORIZED");
    }

    const wrong = await authenticateApiKey("Bearer tv_live_invalid_key_000000", store, NOW);
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.status).toBe(401);

    const first = await authenticateApiKey(`Bearer ${rawKey}`, store, NOW);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.client.plan).toBe("pro");
      expect(first.quota.remainingDaily).toBe(1);
    }

    const second = await authenticateApiKey(rawKey, store, NOW);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.quota.remainingDaily).toBe(0);

    const exceededDaily = await authenticateApiKey(rawKey, store, NOW);
    expect(exceededDaily.ok).toBe(false);
    if (!exceededDaily.ok) {
      expect(exceededDaily.status).toBe(429);
      expect(exceededDaily.code).toBe("QUOTA_EXCEEDED");
      expect(exceededDaily.retryAfterSec).toBeGreaterThan(0);
    }
  });

  it("enforces per-minute RPM rate limiting separately from daily quota", async () => {
    const store = createMemoryApiClientStore();
    const { rawKey, keyPrefix, keyHash } = generateApiKey("tv_live_");
    await store.insert({
      name: "Tight RPM",
      keyPrefix,
      keyHash,
      plan: "free",
      rpmLimit: 1,
      dailyLimit: 100,
      allowSynthetic: false,
      isActive: true,
    });

    const ok = await authenticateApiKey(rawKey, store, NOW);
    expect(ok.ok).toBe(true);

    const blocked = await authenticateApiKey(rawKey, store, new Date(NOW.getTime() + 5_000));
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.status).toBe(429);
      expect(blocked.code).toBe("RATE_LIMITED");
      expect(blocked.retryAfterSec).toBeGreaterThan(0);
    }

    const nextMinute = await authenticateApiKey(rawKey, store, new Date(NOW.getTime() + 65_000));
    expect(nextMinute.ok).toBe(true);
  });
});

describe("API v1 — Region & Metro Expansion", () => {
  it("expands metro areas and travel regions cleanly without duplicates", () => {
    expect(expandLocations(["SAO"])).toEqual(["GRU", "CGH", "VCP"]);
    const europe = expandLocations(["EUR", "LIS"]);
    expect(europe).toContain("LIS");
    expect(europe).toContain("MAD");
    expect(europe).toContain("CDG");
    expect(new Set(europe).size).toBe(europe.length);
  });
});

describe("API v1 — Availability, Calendar & Routes Services", () => {
  async function seedRepo() {
    const repo = new MemoryMonitoringRepository();
    const engine = new DealScoringEngine(() => NOW);
    await repo.storeFx([
      { currency: "EUR", buy: 6.0, sell: 6.05, quotedAt: "2026-12-01T10:00:00Z", bulletin: "Fechamento" },
    ]);
    const [route] = await repo.ensureRoutes(
      [{ origin: "GRU", destination: "LIS", cabin: "business", region: "europa" }],
      NOW,
    );
    const fx = await repo.latestFx(NOW, false);

    const cash: NormalizedCashFare = {
      kind: "cash",
      providerId: "google_flights_searchapi",
      sourceKey: "cash-gru-lis-2027-02-15",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-02-15",
      cabin: "business",
      price: { amount: 9200, currency: "BRL" },
      operatingCarriers: ["TP"],
      flightNumbers: ["TP84"],
      stops: 0,
      durationMin: 575,
      availability: "confirmed",
      isSynthetic: false,
      observedAt: "2026-12-01T11:50:00Z",
    };
    const award: NormalizedAwardFare = {
      kind: "award",
      providerId: "economilha",
      sourceKey: "award-smiles-gru-lis-2027-02-15",
      program: "smiles",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-02-15",
      cabin: "business",
      miles: 90_000,
      taxes: { amount: 68, currency: "EUR" },
      operatingCarriers: ["TP"],
      flightNumbers: ["TP84"],
      stops: 0,
      durationMin: 575,
      seatsAvailable: 2,
      availability: "confirmed",
      isSynthetic: false,
      observedAt: "2026-12-01T11:55:00Z",
    };

    const cashScoring = engine.evaluate({ fare: cash, fx });
    const awardScoring = engine.evaluate({ fare: award, cash, fx, minRouteDurationMin: 575 });
    const expiresAt = new Date(NOW.getTime() + 3_600_000).toISOString();

    const [claim] = await repo.claimRoutes([route.id], "seed-worker", NOW);
    await repo.finish(
      claim,
      {
        snapshots: [
          { routeId: route.id, fingerprint: "cash-1", fare: cash, scoring: cashScoring, expiresAt },
          {
            routeId: route.id,
            fingerprint: "award-1",
            fare: award,
            scoring: awardScoring,
            comparison: cash,
            minRouteDurationMin: 575,
            expiresAt,
          },
        ],
        updates: {
          cash: {
            providerId: "google_flights_searchapi",
            status: "OK",
            fetchedAt: "2026-12-01T11:50:00Z",
            nextRefreshAt: expiresAt,
            nextDate: null,
            consecutiveFailures: 0,
          },
          award: {
            providerId: "economilha",
            status: "OK",
            fetchedAt: "2026-12-01T11:55:00Z",
            nextRefreshAt: expiresAt,
            nextDate: null,
            consecutiveFailures: 0,
          },
        },
        invalidate: [],
      },
      NOW,
    );
    return repo;
  }

  it("returns absolute https deepLink for cash fares without raw provider url", async () => {
    const repo = await seedRepo();
    const res = await queryAvailability(
      repo,
      {
        origins: ["SAO"],
        destinations: ["EUR"],
        cabin: "business",
        mode: "cash",
        limit: 25,
      },
      { synthetic: false, now: NOW, appBaseUrl: "https://travel-vision.vercel.app" },
    );

    expect(res.items).toHaveLength(1);
    expect(res.items[0].deepLink).toMatch(/^https:\/\/travel-vision\.vercel\.app\/api\/voos\/comprar\?/);
  });

  it("returns availability enriched with Brazilian bank transfer paths and CPM verdict", async () => {
    const repo = await seedRepo();
    const res = await queryAvailability(
      repo,
      {
        origins: ["SAO"],
        destinations: ["EUR"],
        cabin: "business",
        mode: "award",
        limit: 25,
      },
      { synthetic: false, now: NOW },
    );

    expect(res.items).toHaveLength(1);
    const offer = res.items[0];
    expect(offer.origin).toBe("GRU");
    expect(offer.destination).toBe("LIS");
    expect(offer.program).toBe("smiles");
    expect(offer.cpm.verdict).toBe("MILES");
    expect(offer.transferOptions.length).toBeGreaterThan(0);
    const livelo = offer.transferOptions.find((t) => t.from === "livelo");
    expect(livelo).toMatchObject({
      from: "livelo",
      ratioLabel: "1:1",
      pointsNeeded: 90_000,
      verified: true,
    });
  });

  it("aggregates a daily calendar combining lowest award miles and lowest cash fare", async () => {
    const repo = await seedRepo();
    const cal = await queryCalendar(
      repo,
      {
        origins: ["GRU"],
        destinations: ["LIS"],
        cabin: "business",
        departFrom: "2027-02-01",
        departTo: "2027-02-28",
      },
      { synthetic: false, now: NOW },
    );

    expect(cal.days).toHaveLength(1);
    expect(cal.days[0]).toMatchObject({
      date: "2027-02-15",
      lowestMiles: 90_000,
      bestProgram: "smiles",
      lowestCashBrl: 9200,
      bestVerdict: "MILES",
      directAward: true,
      seatsAvailable: 2,
    });
    expect(cal.days[0].transferOptions.some((t) => t.from === "livelo")).toBe(true);
  });

  it("lists monitored routes with channel freshness and summary counts", async () => {
    const repo = await seedRepo();
    const out = await queryRoutes(repo, { origins: ["SAO"], limit: 50 }, NOW);
    expect(out.routes).toHaveLength(1);
    expect(out.routes[0]).toMatchObject({
      origin: "GRU",
      destination: "LIS",
      cabin: "business",
      lastAwardStatus: "OK",
      lastCashStatus: "OK",
    });
    expect(out.summary.totalRoutes).toBe(1);
  });
});
