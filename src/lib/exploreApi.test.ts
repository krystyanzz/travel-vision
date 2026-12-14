import { describe, expect, it } from "vitest";
import { buildExploreSearchParams, type ExploreFilters } from "./exploreApi";

const base: ExploreFilters = { origins: [], destinations: [], cabin: "", mode: "both", programs: [], minDealScore: null,
  verdict: "", directOnly: false, userCpmCostBrl: null, minSeats: null, maxMiles: null };

describe("buildExploreSearchParams (miles-first)", () => {
  it("serializes minSeats and maxMiles only when set", () => {
    expect(buildExploreSearchParams(base).toString()).toBe("");
    const params = buildExploreSearchParams({ ...base, minSeats: 2, maxMiles: 60000, cabin: "business", userCpmCostBrl: 17.5 });
    expect(params.get("minSeats")).toBe("2");
    expect(params.get("maxMiles")).toBe("60000");
    expect(params.get("cabin")).toBe("business");
    expect(params.get("userCpmCostBrl")).toBe("17.50");
  });

  it("drops out-of-range seat counts and non-positive miles ceilings", () => {
    const params = buildExploreSearchParams({ ...base, minSeats: 0, maxMiles: 0 });
    expect(params.has("minSeats")).toBe(false);
    expect(params.has("maxMiles")).toBe(false);
    expect(buildExploreSearchParams({ ...base, minSeats: 12 }).has("minSeats")).toBe(false);
  });
});

it("envia os limites do período", () => {
  const dates = { departFrom: "2027-10-01", departTo: "2027-10-31" };
  expect(Object.fromEntries(buildExploreSearchParams({ ...base, ...dates }))).toMatchObject(dates);
});
