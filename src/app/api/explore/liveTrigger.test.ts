import { describe, expect, it } from "vitest";
import { exploreQuerySchema, type ExploreResponse, type FareItem, type ProviderCapabilities } from "../../../core/contracts";
import { needsLiveSearch } from "./handler";

const caps = (overrides: Partial<ProviderCapabilities> = {}): ProviderCapabilities => ({ mode: "live", awardLive: true,
  premiumCashLive: true, economyCashLive: true, activeAwardProvider: "seats_aero",
  activeCashProviders: ["travelpayouts", "google_flights_serpapi"], ...overrides });
const response = (kinds: FareItem["kind"][]) => ({ items: kinds.map(kind => ({ kind })) }) as unknown as ExploreResponse;
const q = (raw: Record<string, string>) => exploreQuerySchema.parse(raw);

describe("needsLiveSearch", () => {
  it("asks Seats.aero for miles when the cache has no award rows for a miles-first search", () => {
    expect(needsLiveSearch(q({ cabin: "business" }), response(["cash"]), caps())).toBe(true);
    expect(needsLiveSearch(q({ origins: "GRU", destinations: "MAD" }), response(["cash"]), caps())).toBe(true);
    expect(needsLiveSearch(q({ cabin: "business" }), response(["award"]), caps({ premiumCashLive: false }))).toBe(false);
    expect(needsLiveSearch(q({ cabin: "business", mode: "cash" }), response([]), caps({ premiumCashLive: false }))).toBe(false);
  });

  it("only triggers premium cash for non-economy cabins with a concrete destination", () => {
    const noAward = caps({ awardLive: false });
    expect(needsLiveSearch(q({ cabin: "first", destinations: "LIS" }), response(["award"]), noAward)).toBe(true);
    expect(needsLiveSearch(q({ cabin: "first" }), response([]), noAward)).toBe(false);
    expect(needsLiveSearch(q({ cabin: "economy", destinations: "LIS" }), response(["cash"]), noAward)).toBe(false);
  });

  it("never triggers anything without live sources (Travelpayouts only covers empty economy searches)", () => {
    const tpOnly = caps({ awardLive: false, premiumCashLive: false, activeAwardProvider: null, activeCashProviders: ["travelpayouts"] });
    expect(needsLiveSearch(q({ cabin: "business", destinations: "MAD" }), response([]), tpOnly)).toBe(false);
    expect(needsLiveSearch(q({ origins: "CWB" }), response([]), tpOnly)).toBe(true);
    expect(needsLiveSearch(q({ origins: "CWB" }), response([]), caps({ awardLive: false, premiumCashLive: false,
      economyCashLive: false }))).toBe(false);
  });
});
