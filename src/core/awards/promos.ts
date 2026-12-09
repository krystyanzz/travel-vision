import { z } from "zod";
import { milesSchema, programSchema } from "../contracts/fares";
import {
  historicalBonusLabel, transferBonusBenchmarkSchema, transferBonusPromoSchema,
  type TransferBonusPromo, type TransferPromosQuery,
} from "../contracts/promos";
import { benchmarkForProgram } from "../cpm/benchmarks";
import { round2 } from "../cpm/engine";
import { programName, TRANSFER_ROUTES } from "../miles/programs";
import { simulateTransfer } from "../miles/simulator";

// Add an entry only after reviewing the dated terms on the bank or program website.
export const CURATED_ACTIVE_PROMOS: readonly TransferBonusPromo[] = [];

function verifiedRoute(bankId: string, programId: string) {
  return TRANSFER_ROUTES.find(route => route.verified && route.from === bankId && route.to === programId);
}

const historicalRanges = [
  { bank: "livelo", program: "smiles", min: 70, max: 100 },
  { bank: "livelo", program: "latam_pass", min: 30, max: 40 },
  { bank: "livelo", program: "azul_fidelidade", min: 70, max: 100 },
  { bank: "esfera", program: "avios", min: 30, max: 50, note: "Transferência para o Iberia Club (Avios)." },
  { bank: "c6_atomos", program: "tap", min: 30, max: 60 },
  { bank: "itau", program: "smiles", min: 40, max: 70,
    note: "Em outubro de 2026, o bônus foi de 40% para o público geral e de 70% para Clube Smiles, Magno ou Diamante.",
    source: "https://www.smiles.com.br/portal/campanhas/bancos-itau-10-2026" },
];

export const HISTORICAL_BONUS_BENCHMARKS = historicalRanges.flatMap(range => {
  const route = verifiedRoute(range.bank, range.program);
  if (!route) return [];
  return [transferBonusBenchmarkSchema.parse({
    kind: "historical", labelPtBr: historicalBonusLabel,
    bankId: route.from, bankName: programName(route.from), programId: route.to, programName: programName(route.to),
    baseRatio: route.ratio, baseRatioLabel: route.ratioLabel, minBonusPct: range.min, maxBonusPct: range.max,
    note: range.note, historicalSourceUrl: range.source,
  })];
});

const transferInputSchema = z.object({
  bankId: programSchema, programId: programSchema, points: milesSchema, bonusPct: z.number().nonnegative(),
  /** Acquisition cost in BRL per 1,000 bank points, as used by the existing simulator. */
  sourceCostPerThousand: z.number().nonnegative().optional(),
});

export function computeBonusTransfer(input: z.input<typeof transferInputSchema>) {
  const { bankId, programId, points, bonusPct, sourceCostPerThousand } = transferInputSchema.parse(input);
  const route = verifiedRoute(bankId, programId);
  if (!route) throw new RangeError("Não há paridade verificada para essa transferência.");
  const result = simulateTransfer({
    points, ratio: route.ratio, bonusPercent: bonusPct, sourceCostPerThousand: sourceCostPerThousand ?? 0,
  });
  return {
    baseMiles: result.baseMiles, bonusMiles: result.bonusMiles, totalMiles: result.milesReceived,
    effectiveRatio: result.milesReceived / points,
    estimatedValueBrl: round2(result.milesReceived / 1000 * benchmarkForProgram(programId)),
    effectiveCpmBrl: sourceCostPerThousand !== undefined && result.milesReceived > 0 ? result.costPerThousand : null,
  };
}

export function listTransferPromos(
  query: TransferPromosQuery = {}, now = new Date(), curated: readonly TransferBonusPromo[] = CURATED_ACTIVE_PROMOS,
) {
  const matches = (pair: { bankId: string; programId: string }) =>
    (!query.bank || pair.bankId === query.bank) && (!query.program || pair.programId === query.program);
  const time = now.getTime();
  const activePromos = curated.filter(p => {
    if (!matches(p) || p.status !== "active" || !transferBonusPromoSchema.safeParse(p).success) return false;
    const route = verifiedRoute(p.bankId, p.programId);
    return route?.ratio === p.baseRatio && Date.parse(p.verifiedAt) <= time
      && Date.parse(p.startsAt) <= time && time <= Date.parse(p.endsAt);
  });
  return {
    version: "v2" as const, activePromos,
    historicalBenchmarks: query.includeBenchmarks === false ? [] : HISTORICAL_BONUS_BENCHMARKS.filter(matches),
    disclaimerPtBr: "As faixas históricas descrevem campanhas passadas. Confirme o bônus, a elegibilidade e o prazo no regulamento oficial antes de transferir.",
    generatedAt: now.toISOString(),
  };
}
