import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/v2/awards/promos/route";
import { transferBonusPromoSchema, type TransferBonusPromo } from "../contracts/promos";
import { computeBonusTransfer, listTransferPromos } from "./promos";

const promo: TransferBonusPromo = {
  id: "test-only", bankId: "livelo", bankName: "Livelo", programId: "smiles", programName: "Smiles",
  baseRatio: 1, baseRatioLabel: "1:1", bonusPct: 80, effectiveMilesPerPoint: 1.8,
  startsAt: "2026-06-01T10:00:00-03:00", endsAt: "2026-06-02T23:59:59-03:00",
  verifiedAt: "2026-06-01T12:00:00Z", sourceUrl: "https://www.smiles.com.br/campanha-teste", status: "active",
};
const now = new Date(promo.startsAt);

describe("curated bonus radar", () => {
  it("keeps historical ranges distinct and filters by both bank and program", () => {
    const result = listTransferPromos({ bank: "esfera", program: "avios" }, now);
    expect(result.activePromos).toEqual([]);
    expect(result.historicalBenchmarks).toHaveLength(1);
    expect(result.historicalBenchmarks[0]).toMatchObject({
      kind: "historical", baseRatio: 0.5, baseRatioLabel: "2:1", minBonusPct: 30, maxBonusPct: 50,
    });
    expect(listTransferPromos({ bank: "livelo", program: "tap" }, now).historicalBenchmarks).toEqual([]);
    expect(listTransferPromos({ includeBenchmarks: false }, now).historicalBenchmarks).toEqual([]);
  });

  it("publishes only verified, active entries inside the inclusive validity window", () => {
    const at = (time: number) => listTransferPromos({}, new Date(time), [promo]).activePromos;
    expect(at(Date.parse(promo.startsAt) - 1)).toEqual([]);
    expect(at(Date.parse(promo.startsAt))).toEqual([promo]);
    expect(at(Date.parse(promo.endsAt))).toEqual([promo]);
    expect(at(Date.parse(promo.endsAt) + 1)).toEqual([]);
    expect(listTransferPromos({ bank: "itau" }, now, [promo]).activePromos).toEqual([]);
    expect(listTransferPromos({ program: "tap" }, now, [promo]).activePromos).toEqual([]);
    for (const entry of [
      { ...promo, verifiedAt: promo.endsAt }, { ...promo, status: "expired" as const },
      { ...promo, sourceUrl: "https://example.org/" },
      { ...promo, programId: "tap" },
    ]) {
      expect(listTransferPromos({}, now, [entry]).activePromos).toEqual([]);
    }
  });

  it("rejects unofficial or insecure sources and reversed dates", () => {
    for (const sourceUrl of ["http://www.smiles.com.br/", "https://smiles.com.br.example.org/", "https://example.org/"]) {
      expect(transferBonusPromoSchema.safeParse({ ...promo, sourceUrl }).success).toBe(false);
    }
    expect(transferBonusPromoSchema.safeParse({ ...promo, endsAt: promo.verifiedAt }).success).toBe(false);
  });
});

describe("computeBonusTransfer", () => {
  const input = { bankId: "esfera", programId: "avios", points: 20_000, bonusPct: 40 };
  it("uses standard parity before the bonus and values the actual miles at the program benchmark", () => {
    expect(computeBonusTransfer({ ...input, sourceCostPerThousand: 14 })).toEqual({
      baseMiles: 10_000, bonusMiles: 4_000, totalMiles: 14_000, effectiveRatio: 0.7,
      estimatedValueBrl: 770, effectiveCpmBrl: 20,
    });
    expect(computeBonusTransfer(input).effectiveCpmBrl).toBeNull();
    expect(computeBonusTransfer({ ...input, sourceCostPerThousand: 0 }).effectiveCpmBrl).toBe(0);
  });

  it("rounds fractional awards down and omits CPM when no miles accrue", () => {
    expect(computeBonusTransfer({ ...input, points: 5 })).toMatchObject({ baseMiles: 2, bonusMiles: 0, totalMiles: 2 });
    expect(computeBonusTransfer({ ...input, points: 1, sourceCostPerThousand: 10 }).effectiveCpmBrl).toBeNull();
  });

  it("rejects unavailable routes and invalid amounts", () => {
    for (const override of [
      { bankId: "livelo", programId: "tap" }, { bankId: "itau", programId: "tap" },
      { points: -1 }, { points: 1.5 }, { bonusPct: Infinity }, { sourceCostPerThousand: -1 },
    ]) expect(() => computeBonusTransfer({ ...input, ...override })).toThrow();
  });
});

describe("GET /api/v2/awards/promos", () => {
  const get = (query: string) => GET(new Request("https://example.org/api/v2/awards/promos" + query));
  it("returns the public v2 payload, with benchmarks enabled by default", async () => {
    const response = await get("?bank=livelo&program=latam_pass");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=300, stale-while-revalidate=1800");
    expect(await response.json()).toMatchObject({
      version: "v2", activePromos: [], historicalBenchmarks: [{ minBonusPct: 30, maxBonusPct: 40 }],
      generatedAt: expect.any(String), disclaimerPtBr: expect.stringMatching(/históric/i),
    });
    expect((await (await get("?includeBenchmarks=false")).json()).historicalBenchmarks).toEqual([]);
  });
  it.each(["?bank=invalid!", "?program=%20", "?includeBenchmarks=maybe"])("rejects invalid query %s", async query => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  });
});
