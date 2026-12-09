import { describe, expect, it } from "vitest";
import type { AwardOfferV2, AwardTransferPath } from "@/core/contracts/awards";
import { computeTypicalCashSavings, computeWalletCoverageForOffer } from "./walletCoverage";

const history = (...values: (number | null)[]) => values.map(cashBrl => ({ cashBrl }));
const eight = (price: number) => history(...Array<number>(8).fill(price));

describe("computeTypicalCashSavings", () => {
  it("requires eight finite positive cash observations", () => {
    expect(computeTypicalCashSavings([...eight(1000).slice(1), ...history(null, 0, -1, Infinity, NaN)], 500)).toBeNull();
  });

  it("averages the middle pair of unordered samples without mutating history", () => {
    const points = history(2000, 600, 1200, 800, 900, 1100, 500, 3000, null);
    const original = [...points];
    const result = computeTypicalCashSavings(points, 900);
    expect(result).toMatchObject({ medianBrl: 1000, savingsBrl: 100, savingsPct: 10, sampleCount: 8 });
    expect(result?.labelPtBr.replace(/\s/g, " ")).toBe("R$ 100 abaixo do típico (8 amostras)");
    expect(points).toEqual(original);
  });

  it("uses the middle observation for odd counts and includes both exact thresholds", () => {
    expect(computeTypicalCashSavings([...eight(1000), ...history(9000)], 950))
      .toMatchObject({ medianBrl: 1000, savingsBrl: 50, savingsPct: 5, sampleCount: 9 });
  });

  it.each([[800, 750.01], [2000, 1900.01], [900, 900], [800, 801]])(
    "omits insignificant savings on median %s and current price %s", (median, price) => {
      expect(computeTypicalCashSavings(eight(median), price)).toBeNull();
    },
  );

  it.each([null, undefined, -20, 0, NaN, Infinity])("rejects invalid current price %s", price => {
    expect(computeTypicalCashSavings(eight(1000), price)).toBeNull();
  });
});

const bank: AwardTransferPath = {
  bankId: "esfera", bankName: "Esfera", ratio: 0.5, ratioLabel: "2:1", pointsRequired: 30_000,
  minPoints: 15_000, verified: true, sourceUrl: "https://www.esfera.com.vc", verifiedAt: "2026-12-01",
};
const offer: Pick<AwardOfferV2, "program" | "programName" | "miles" | "milesRange" | "transferPaths"> = {
  program: "avios", programName: "Avios", miles: 15_000, milesRange: { min: 15_000, max: 21_000 },
  transferPaths: [bank],
};
const today = new Date(2026, 11, 9, 12);
const entry = (programId: string, balance: number, expiresAt?: string) => ({ programId, balance, expiresAt });

describe("computeWalletCoverageForOffer", () => {
  it("ignores expired, unrelated and invalid balances", () => {
    expect(computeWalletCoverageForOffer(offer, [
      entry("avios", 50_000, "2026-12-08"), entry("smiles", 80_000), entry("esfera", Infinity),
      entry("esfera", -200), entry("esfera", 0),
    ], today)).toBeNull();
    expect(computeWalletCoverageForOffer(offer, [], today)).toBeNull();
  });

  it("combines valid entries in a program and prefers direct miles when sufficient", () => {
    const result = computeWalletCoverageForOffer(offer, [
      entry("avios", 6000, "2026-12-09"), entry("avios", 15_000), entry("esfera", 50_000),
    ], today);
    expect(result).toMatchObject({ sourceName: "Avios", balance: 21_000, missing: 0, isTransfer: false });
  });

  it("counts bank points at their actual parity against the upper end of a range", () => {
    expect(computeWalletCoverageForOffer(offer, [entry("esfera", 30_000)], today))
      .toMatchObject({ sourceName: "Esfera", balance: 30_000, missing: 12_000, isTransfer: true });
  });

  it("uses direct miles toward the redemption before calculating a bank top-up", () => {
    expect(computeWalletCoverageForOffer(offer, [entry("avios", 6000), entry("esfera", 30_000)], today))
      .toMatchObject({ directMiles: 6000, sourceName: "Esfera", missing: 0 });
  });

  it("respects minimum transfers and reports a direct balance shortage with no bank", () => {
    const flat = { ...offer, milesRange: null, miles: 3000, transferPaths: [{ ...bank, pointsRequired: 6000 }] };
    expect(computeWalletCoverageForOffer(flat, [entry("esfera", 14_999)], today)?.missing).toBe(1);
    expect(computeWalletCoverageForOffer(flat, [entry("avios", 2000)], today)?.missing).toBe(1000);
  });

  it("chooses a fully funded verified path and ignores unverified transfer ratios", () => {
    const paths = [bank, { ...bank, bankId: "livelo", bankName: "Livelo" }];
    const wallet = [entry("livelo", 90_000), entry("esfera", 40_000)];
    expect(computeWalletCoverageForOffer({ ...offer, transferPaths: paths }, wallet, today))
      .toMatchObject({ sourceName: "Livelo", missing: 0 });
    expect(computeWalletCoverageForOffer({ ...offer, transferPaths: [{ ...bank, verified: false }] }, wallet, today))
      .toBeNull();
  });
});
