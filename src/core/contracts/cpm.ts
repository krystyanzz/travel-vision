import { z } from "zod";
import { moneySchema, timestampSchema } from "./fares";

export const verdictSchema = z.enum(["MILES", "CASH", "HOLD"]);
export const dealScoreValueSchema = z.number().int().min(0).max(100);
export const scoringWarningSchema = z.enum(["INVALID_INPUT", "MISSING_OR_STALE_FX_RATE", "MISSING_CASH_REFERENCE",
  "STALE_COMPARISON_PAIR", "INSUFFICIENT_HISTORY", "MISSING_AWARD_TAXES"]);
export const cpmReasonSchema = z.enum([...scoringWarningSchema.options, "HIGH_TAXES", "ABOVE_REFERENCE",
  "BELOW_REFERENCE", "INDIFFERENCE", "CASH_HISTORY"]);
export const cpmResultSchema = z.object({
  achievedBrl: z.number().nullable(), referenceCostBrl: z.number().nullable(),
  awardEffectiveCostBrl: z.number().nullable(), savingsBrl: z.number().nullable(),
  savingsPct: z.number().nullable(), verdict: verdictSchema,
  verdictLabelPtBr: z.enum(["VALE MILHAS", "VALE DINHEIRO", "AGUARDAR"]),
  reason: cpmReasonSchema,
  expiringMilesHint: z.literal(true).optional(),
});
export const scoreBreakdownSchema = z.object({
  cpm: z.number(), historical: z.number(), quality: z.number(), availability: z.number(), penalties: z.number(),
});
export const dealScoreResultSchema = z.object({
  total: dealScoreValueSchema,
  label: z.enum(["Achado Raro", "Ótima Oportunidade", "Bom Negócio", "Preço Comum"]),
  breakdown: scoreBreakdownSchema,
});
export const pricingSchema = z.object({
  cashOriginal: moneySchema.optional(), cashBrl: z.number().nullable().optional(), miles: z.number().int().optional(),
  taxesOriginal: moneySchema.nullable().optional(), taxesBrl: z.number().nullable().optional(),
  fxRateUsed: z.number().nullable().optional(), fxQuotedAt: timestampSchema.nullable().optional(),
  cashReferenceBrl: z.number().nullable().optional(), cashReferenceProviderId: z.string().nullable().optional(),
});
export const scoringResultSchema = z.object({
  pricing: pricingSchema, cpm: cpmResultSchema, dealScore: dealScoreResultSchema, warnings: z.array(scoringWarningSchema),
});
export type Verdict = z.infer<typeof verdictSchema>;
export type CpmReason = z.infer<typeof cpmReasonSchema>;
export type CpmResult = z.infer<typeof cpmResultSchema>;
export type DealScoreResult = z.infer<typeof dealScoreResultSchema>;
export type ScoreBreakdown = z.infer<typeof scoreBreakdownSchema>;
export type ScoringWarning = z.infer<typeof scoringWarningSchema>;
export type ScoringResult = z.infer<typeof scoringResultSchema>;
export interface HistoryStats { p10: number; p50: number; p75: number; sampleCount: number }
