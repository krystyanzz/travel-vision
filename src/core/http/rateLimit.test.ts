import { afterEach, describe, expect, it } from "vitest";
import { checkRateLimit, clientIpFromRequest, resetRateLimitsForTest } from "./rateLimit";

describe("rateLimit", () => {
  afterEach(() => resetRateLimitsForTest());

  it("bloqueia excesso dentro da janela e libera após expirar", () => {
    const t0 = 1_700_000_000_000;
    expect(checkRateLimit("k:1", { maxRequests: 2, windowMs: 60_000, nowMs: t0 }).allowed).toBe(true);
    expect(checkRateLimit("k:1", { maxRequests: 2, windowMs: 60_000, nowMs: t0 + 1000 }).allowed).toBe(true);
    const blocked = checkRateLimit("k:1", { maxRequests: 2, windowMs: 60_000, nowMs: t0 + 2000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(58);
    expect(checkRateLimit("k:1", { maxRequests: 2, windowMs: 60_000, nowMs: t0 + 61_000 }).allowed).toBe(true);
  });

  it("extrai o primeiro IP de x-forwarded-for", () => {
    const req = new Request("https://example.com", { headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } });
    expect(clientIpFromRequest(req)).toBe("203.0.113.9");
  });
});
