import { describe, expect, it } from "vitest";
import {
  checkRateLimitAsync,
  resetRateLimitsForTest,
  type RateLimitStore,
} from "./rateLimit";

describe("Persistent Rate Limiter (Sprint B4)", () => {
  it("enforces fixed-window limits via persistent store and resets on next window", async () => {
    const counts = new Map<string, number>();
    const store: RateLimitStore = {
      async increment(bucketKey, windowStart, _expiresAt) {
        const k = `${bucketKey}|${windowStart.toISOString()}`;
        const next = (counts.get(k) ?? 0) + 1;
        counts.set(k, next);
        return next;
      },
    };

    const opts = { maxRequests: 2, windowMs: 60_000, nowMs: Date.parse("2026-12-07T12:00:10Z"), store };
    const r1 = await checkRateLimitAsync("voos:1.2.3.4", opts);
    expect(r1).toEqual({ allowed: true, retryAfterSec: 0, remaining: 1 });

    const r2 = await checkRateLimitAsync("voos:1.2.3.4", { ...opts, nowMs: Date.parse("2026-12-07T12:00:25Z") });
    expect(r2).toEqual({ allowed: true, retryAfterSec: 0, remaining: 0 });

    const r3 = await checkRateLimitAsync("voos:1.2.3.4", { ...opts, nowMs: Date.parse("2026-12-07T12:00:40Z") });
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);
    expect(r3.retryAfterSec).toBe(20);

    // Next minute window resets cleanly
    const r4 = await checkRateLimitAsync("voos:1.2.3.4", { ...opts, nowMs: Date.parse("2026-12-07T12:01:01Z") });
    expect(r4).toEqual({ allowed: true, retryAfterSec: 0, remaining: 1 });
  });

  it("falls back gracefully to in-memory limiter when persistent store fails", async () => {
    resetRateLimitsForTest();
    const brokenStore: RateLimitStore = {
      async increment() {
        const err = new Error("relation api_rate_limits does not exist") as Error & { code?: string };
        err.code = "42P01";
        throw err;
      },
    };

    const opts = { maxRequests: 1, windowMs: 60_000, nowMs: Date.parse("2026-12-07T12:00:00Z"), store: brokenStore };
    const first = await checkRateLimitAsync("fallback:9.9.9.9", opts);
    expect(first.allowed).toBe(true);

    const second = await checkRateLimitAsync("fallback:9.9.9.9", { ...opts, nowMs: Date.parse("2026-12-07T12:00:05Z") });
    expect(second.allowed).toBe(false);
  });
});
