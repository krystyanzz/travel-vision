import { describe, expect, it } from "vitest";
import type { FareItem } from "@/core/contracts";
import { awardEquivalent } from "./exploreHelpers";

function item(
  overrides: Partial<FareItem["pricing"]> & {
    kind?: FareItem["kind"];
    program?: string;
    warnings?: FareItem["warnings"];
  } = {},
): FareItem {
  const { kind = "award", program = "avios", warnings = [], ...pricing } = overrides;
  return {
    kind,
    program,
    warnings,
    pricing: { miles: 42500, taxesBrl: 480, cashReferenceBrl: 9840, cashBrl: null, ...pricing },
  } as unknown as FareItem;
}

describe("awardEquivalent", () => {
  it("prices miles + taxes at the user's milheiro and computes net savings vs cash", () => {
    expect(awardEquivalent(item(), 18)).toEqual({ cpmBrl: 18, basis: "user", totalBrl: 1245, taxesKnown: true, savingsBrl: 8595 });
  });

  it("never invents savings when taxes are unknown even if cash reference is present", () => {
    expect(awardEquivalent(item({ taxesBrl: null, cashReferenceBrl: 9840 }), 18)).toEqual({
      cpmBrl: 18, basis: "user", totalBrl: null, taxesKnown: false, savingsBrl: null,
    });
    expect(awardEquivalent(item({ taxesBrl: null, cashReferenceBrl: null }), null)).toEqual({
      cpmBrl: 55, basis: "benchmark", totalBrl: null, taxesKnown: false, savingsBrl: null,
    });
  });

  it("suspends savings when the comparison pair is stale or FX is missing", () => {
    expect(awardEquivalent(item({ warnings: ["STALE_COMPARISON_PAIR"] }), 18)).toEqual({
      cpmBrl: 18, basis: "user", totalBrl: 1245, taxesKnown: true, savingsBrl: null,
    });
    expect(awardEquivalent(item({ warnings: ["MISSING_OR_STALE_FX_RATE"] }), 18)).toEqual({
      cpmBrl: 18, basis: "user", totalBrl: null, taxesKnown: false, savingsBrl: null,
    });
  });

  it("returns null for cash rows or awards without miles", () => {
    expect(awardEquivalent(item({ kind: "cash" }), 18)).toBeNull();
    expect(awardEquivalent(item({ miles: undefined }), 18)).toBeNull();
  });
});
