import { describe, expect, it } from "vitest";
import { estimateSweetSpotCost, findSweetSpots, SWEET_SPOTS } from "./sweetSpots";

describe("reference sweet spots catalog", () => {
  it("is honest reference data, never live availability", () => {
    expect(SWEET_SPOTS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(SWEET_SPOTS.map(spot => spot.id)).size).toBe(SWEET_SPOTS.length);
    for (const spot of SWEET_SPOTS) {
      expect(spot.kind).toBe("reference_table");
      expect(spot.officialSourceUrl).toMatch(/^https:\/\//);
      expect(spot.typicalMilesFrom).toBeGreaterThan(0);
      expect(spot.typicalMilesTo).toBeGreaterThanOrEqual(spot.typicalMilesFrom);
      expect(spot.estimatedTaxesBrl).toBeGreaterThanOrEqual(0);
      expect(spot.corridor.origins.every(code => /^[A-Z]{3}$/.test(code))).toBe(true);
      expect(spot.corridor.destinations.every(code => /^[A-Z]{3}$/.test(code))).toBe(true);
      expect(spot.highlight.length).toBeGreaterThan(20);
      expect(spot.lastReviewed).toMatch(/^\d{4}-\d{2}$/);
      for (const path of spot.transferPartnersBr) expect(path.ratio === null || /^\d+(,\d+)?:\d+$/.test(path.ratio)).toBe(true);
      if (spot.programId === "tap") expect(spot.transferPartnersBr.some(path => path.from === "livelo")).toBe(false);
      // Nunca carrega campos de snapshot ao vivo.
      expect(spot).not.toHaveProperty("seatsAvailable");
      expect(spot).not.toHaveProperty("isSynthetic");
    }
  });

  it("includes the Iberia Avios GRU→MAD Business off-peak sweet spot", () => {
    const [iberia] = findSweetSpots({ origins: ["GRU"], destinations: ["MAD"], cabin: "business", programs: ["avios"] });
    expect(iberia.spot).toMatchObject({ programId: "avios", typicalMilesFrom: 42500, cabin: "business" });
    expect(iberia.originMatch).toBe("direct");
  });

  it("filters by cabin, destination, program aliases and miles ceiling", () => {
    const business = findSweetSpots({ cabin: "business" });
    expect(business.length).toBeGreaterThan(0);
    expect(business.every(match => match.spot.cabin === "business")).toBe(true);
    const avios = findSweetSpots({ programs: ["iberia"] });
    expect(avios.length).toBeGreaterThan(0);
    expect(avios.every(match => match.spot.programId === "avios")).toBe(true);
    expect(findSweetSpots({ maxMiles: 50000 }).every(match => match.spot.typicalMilesFrom <= 50000)).toBe(true);
    expect(findSweetSpots({ destinations: ["ZZZ"] })).toEqual([]);
  });

  it("keeps Brazilian origins without a direct gateway as positioning options, after direct matches", () => {
    const matches = findSweetSpots({ origins: ["VIX", "GRU"], cabin: "business" });
    expect(matches[0].originMatch).toBe("direct");
    const fromVix = findSweetSpots({ origins: ["VIX"], cabin: "business" });
    expect(fromVix.length).toBeGreaterThan(0);
    expect(fromVix.every(match => match.originMatch === "positioning")).toBe(true);
  });

  it("estimates the BRL cost at the user's milheiro or the program benchmark", () => {
    const iberia = SWEET_SPOTS.find(spot => spot.id === "iberia-gru-mad-business")!;
    expect(estimateSweetSpotCost(iberia, 20)).toEqual({ cpmBrl: 20, basis: "user",
      fromBrl: 42.5 * 20 + iberia.estimatedTaxesBrl, toBrl: (iberia.typicalMilesTo / 1000) * 20 + iberia.estimatedTaxesBrl });
    expect(estimateSweetSpotCost(iberia, null)).toMatchObject({ cpmBrl: 55, basis: "benchmark" });
  });
});
