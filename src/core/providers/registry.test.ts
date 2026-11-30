import { describe, expect, it } from "vitest";
import { createProviders, describeProviderCapabilities, providerMode } from "./registry";

const live = { PROVIDER_MODE: "live", NODE_ENV: "development" } as const;

describe("provider registry (miles-first hybrid)", () => {
  it("activates Seats.aero whenever a key exists, even with a legacy AWARD_PROVIDER=mock", () => {
    const { award } = createProviders({ ...live, AWARD_PROVIDER: "mock", SEATS_AERO_API_KEY: "partner-key" });
    expect(award.id).toBe("seats_aero");
    expect(createProviders({ ...live, SEATS_AERO_API_KEY: "partner-key" }).award.id).toBe("seats_aero");
  });

  it("keeps awards unconfigured without a key or when explicitly disabled", () => {
    expect(createProviders({ ...live, AWARD_PROVIDER: "mock" }).award.id).toBe("award_unconfigured");
    expect(createProviders({ ...live }).award.id).toBe("award_unconfigured");
    expect(createProviders({ ...live, AWARD_PROVIDER: "disabled", SEATS_AERO_API_KEY: "partner-key" }).award.id)
      .toBe("award_unconfigured");
  });

  it("adds an on-demand premium cash provider next to the Travelpayouts bulk economy feed", () => {
    const serp = createProviders({ ...live, TRAVELPAYOUTS_TOKEN: "tp", SERPAPI_API_KEY: "serp" });
    expect(serp.cash.id).toBe("travelpayouts");
    expect(serp.premiumCash?.id).toBe("google_flights_serpapi");
    const search = createProviders({ ...live, TRAVELPAYOUTS_TOKEN: "tp", SEARCHAPI_API_KEY: "search" });
    expect(search.premiumCash?.id).toBe("google_flights_searchapi");
    expect(createProviders({ ...live, TRAVELPAYOUTS_TOKEN: "tp" }).premiumCash).toBeUndefined();
    // Quando o driver principal já é Google Flights ele cobre todas as cabines sozinho.
    const single = createProviders({ ...live, CASH_PROVIDER_DRIVER: "serpapi", SERPAPI_API_KEY: "serp" });
    expect(single.cash.id).toBe("google_flights_serpapi");
    expect(single.premiumCash).toBeUndefined();
  });

  it("describes live capabilities without leaking keys or URLs", () => {
    const env = { ...live, TRAVELPAYOUTS_TOKEN: "tp-secret", SERPAPI_API_KEY: "serp-secret", SEATS_AERO_API_KEY: "seats-secret" };
    const capabilities = describeProviderCapabilities(createProviders(env), providerMode(env));
    expect(capabilities).toEqual({
      mode: "live", awardLive: true, premiumCashLive: true, economyCashLive: true,
      activeAwardProvider: "seats_aero", activeCashProviders: ["travelpayouts", "google_flights_serpapi"],
    });
    expect(JSON.stringify(capabilities)).not.toMatch(/secret|https?:/);
  });

  it("reports the Travelpayouts-only setup honestly", () => {
    const env = { ...live, AWARD_PROVIDER: "mock", TRAVELPAYOUTS_TOKEN: "tp" };
    expect(describeProviderCapabilities(createProviders(env), "live")).toEqual({
      mode: "live", awardLive: false, premiumCashLive: false, economyCashLive: true,
      activeAwardProvider: null, activeCashProviders: ["travelpayouts"],
    });
  });

  it("does not report Seats.aero as live in production without written approval", () => {
    const env = { PROVIDER_MODE: "live", NODE_ENV: "production", SEATS_AERO_API_KEY: "k", TRAVELPAYOUTS_TOKEN: "tp" };
    expect(describeProviderCapabilities(createProviders(env), "live")).toMatchObject({ awardLive: false, activeAwardProvider: null });
  });

  it("reports synthetic mode without any live source", () => {
    expect(describeProviderCapabilities(createProviders({}), "mock")).toEqual({
      mode: "mock", awardLive: false, premiumCashLive: false, economyCashLive: false,
      activeAwardProvider: null, activeCashProviders: [],
    });
  });

  it("composes multiple configured award providers into composite_award with live capability", () => {
    const env = {
      ...live,
      SEATS_AERO_API_KEY: "seats-key",
      ECONOMILHA_API_KEY: "em-key",
      ECONOMILHA_BASE_URL: "https://api.economilha.com/v1",
      AWARDCLAW_API_KEY: "ac_live_key",
      TRAVELPAYOUTS_TOKEN: "tp",
    };
    const providers = createProviders(env);
    expect(providers.award.id).toBe("composite_award");
    expect(describeProviderCapabilities(providers, "live")).toMatchObject({
      awardLive: true,
      activeAwardProvider: "composite_award",
    });
  });
});
