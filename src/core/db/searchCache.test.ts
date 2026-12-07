import { describe, expect, it } from "vitest";
import {
  MemorySharedSearchCache,
  calendarioCacheKey,
  feriasCacheKey,
  voosCacheKey,
} from "./searchCache";

describe("SharedSearchCache (Sprint B2)", () => {
  it("stores and retrieves entries respecting TTL and tracks hitCount", async () => {
    const cache = new MemorySharedSearchCache();
    const t0 = new Date("2026-12-07T12:00:00Z");

    await cache.set(
      {
        cacheKey: "voos:GRU-LIS:2026-12-20::economy",
        namespace: "voos",
        originIata: "GRU",
        destinationIata: "LIS",
        payload: { lowestBrl: 3200 },
        sourceId: "serpapi",
        ttlSeconds: 3600,
      },
      t0,
    );

    const hit1 = await cache.get<{ lowestBrl: number }>("voos:GRU-LIS:2026-12-20::economy", new Date("2026-12-07T12:30:00Z"));
    expect(hit1?.payload).toEqual({ lowestBrl: 3200 });
    expect(hit1?.sourceId).toBe("serpapi");

    const hit2 = await cache.get<{ lowestBrl: number }>("voos:GRU-LIS:2026-12-20::economy", new Date("2026-12-07T12:45:00Z"));
    expect(hit2?.payload).toEqual({ lowestBrl: 3200 });

    const stats = await cache.stats(new Date("2026-12-07T12:45:00Z"));
    expect(stats.activeEntries).toBe(1);
    expect(stats.totalHits).toBe(2);

    // Expired at t0 + 3601s
    const miss = await cache.get("voos:GRU-LIS:2026-12-20::economy", new Date("2026-12-07T13:00:01Z"));
    expect(miss).toBeNull();
  });

  it("enforces atomic distributed refresh lock and cooldown across concurrent callers", async () => {
    const cache = new MemorySharedSearchCache();
    const t0 = new Date("2026-12-07T12:00:00Z");

    const first = await cache.tryAcquireRefreshLock("refresh:GRU-LIS:2026-12", 60, t0);
    const second = await cache.tryAcquireRefreshLock("refresh:GRU-LIS:2026-12", 60, new Date("2026-12-07T12:00:10Z"));
    expect(first).toBe(true);
    expect(second).toBe(false);

    // Finish OK -> 15 min cooldown
    await cache.finishRefreshLock("refresh:GRU-LIS:2026-12", "ok", 900, new Date("2026-12-07T12:00:15Z"));
    expect(await cache.tryAcquireRefreshLock("refresh:GRU-LIS:2026-12", 60, new Date("2026-12-07T12:10:00Z"))).toBe(false);
    expect(await cache.tryAcquireRefreshLock("refresh:GRU-LIS:2026-12", 60, new Date("2026-12-07T12:15:16Z"))).toBe(true);

    // Finish error -> capped short backoff (<= 60s)
    await cache.finishRefreshLock("refresh:GRU-LIS:2026-12", "error", 900, new Date("2026-12-07T12:15:20Z"));
    expect(await cache.tryAcquireRefreshLock("refresh:GRU-LIS:2026-12", 60, new Date("2026-12-07T12:15:40Z"))).toBe(false);
    expect(await cache.tryAcquireRefreshLock("refresh:GRU-LIS:2026-12", 60, new Date("2026-12-07T12:16:21Z"))).toBe(true);
  });

  it("prunes expired cache entries and expired refresh locks", async () => {
    const cache = new MemorySharedSearchCache();
    const t0 = new Date("2026-12-07T12:00:00Z");
    await cache.set(
      {
        cacheKey: "cal:GRU-REC:2026-12",
        namespace: "calendario",
        originIata: "GRU",
        destinationIata: "REC",
        payload: { ida: { "2026-12-20": 520 } },
        sourceId: "travelpayouts",
        ttlSeconds: 600,
      },
      t0,
    );
    await cache.tryAcquireRefreshLock("lock:old", 60, t0);

    const pruned = await cache.pruneExpired(new Date("2026-12-08T13:00:00Z"));
    expect(pruned.cacheDeleted).toBe(1);
    expect(pruned.locksDeleted).toBe(1);
  });

  it("builds deterministic canonical cache keys including all flex filters", () => {
    expect(
      voosCacheKey({ origin: "gru", destination: "lis", departDate: "2026-12-20", returnDate: "2026-12-30", cabin: "economy" }),
    ).toBe("voos:GRU-LIS:2026-12-20:2026-12-30:economy");
    expect(calendarioCacheKey("gru", "rec", ["2027-01", "2026-12"])).toBe("cal:GRU-REC:2026-12,2027-01");
    const base = feriasCacheKey({
      origin: "gru",
      destination: "lis",
      fromMonth: "2027-01",
      toMonth: "2027-03",
      minDays: 7,
      maxDays: 14,
      directOnly: false,
    });
    const withCap = feriasCacheKey({
      origin: "gru",
      destination: "lis",
      fromMonth: "2027-01",
      toMonth: "2027-03",
      minDays: 7,
      maxDays: 14,
      directOnly: false,
      maxPrice: 2000,
    });
    const withWeekdaysA = feriasCacheKey({
      origin: "gru",
      destination: "lis",
      fromMonth: "2027-01",
      toMonth: "2027-03",
      minDays: 7,
      maxDays: 14,
      directOnly: false,
      weekdays: [5, 1, 5],
    });
    const withWeekdaysB = feriasCacheKey({
      origin: "gru",
      destination: "lis",
      fromMonth: "2027-01",
      toMonth: "2027-03",
      minDays: 7,
      maxDays: 14,
      directOnly: false,
      weekdays: [1, 5],
    });
    expect(base).not.toBe(withCap);
    expect(base).not.toBe(withWeekdaysA);
    expect(withWeekdaysA).toBe(withWeekdaysB);
  });
});
