import { z } from "zod";
import { cabinSchema, civilDateSchema, httpsUrlSchema, iataSchema, milesSchema, programSchema, timestampSchema } from "./fares";
import { verdictSchema } from "./cpm";

/**
 * 5-tier evidence taxonomy for the Travel Vision Award API (`/api/v2/awards/*`).
 * Precedence: confirmed > cached > inventory_signal > community_report > chart_estimate.
 */
export const awardEvidenceLevelSchema = z.enum([
  "confirmed",
  "cached",
  "inventory_signal",
  "community_report",
  "chart_estimate",
]);

export const AWARD_EVIDENCE_RANK: Record<z.infer<typeof awardEvidenceLevelSchema>, number> = {
  confirmed: 5,
  cached: 4,
  inventory_signal: 3,
  community_report: 2,
  chart_estimate: 1,
};

export const awardPricingModelSchema = z.enum(["chart_distance", "chart_zone", "dynamic"]);

export const awardRegionSchema = z.enum([
  "south_america",
  "north_america",
  "central_america_caribbean",
  "europe",
  "africa_middle_east",
  "asia_oceania",
  "other",
]);

export const awardEvidenceSchema = z.discriminatedUnion("level", [
  z.object({
    level: z.literal("confirmed"),
    providerId: z.string().min(1),
    observedAt: timestampSchema,
    expiresAt: timestampSchema.optional(),
    seatsAvailable: z.number().int().min(0).max(32767).nullable(),
    seatGuaranteed: z.literal(false),
    labelPtBr: z.string().min(1),
  }),
  z.object({
    level: z.literal("cached"),
    providerId: z.string().min(1),
    observedAt: timestampSchema,
    expiresAt: timestampSchema.optional(),
    seatsAvailable: z.number().int().min(0).max(32767).nullable(),
    seatGuaranteed: z.literal(false),
    labelPtBr: z.string().min(1),
  }),
  z.object({
    level: z.literal("inventory_signal"),
    providerId: z.string().min(1),
    rbd: z.string().regex(/^[A-Z]{1,2}$/),
    operatingCarrier: z.string().min(2).max(3),
    observedAt: timestampSchema,
    expiresAt: timestampSchema.optional(),
    seatGuaranteed: z.literal(false),
    labelPtBr: z.string().min(1),
  }),
  z.object({
    level: z.literal("community_report"),
    reportCount: z.number().int().positive(),
    corroborated: z.boolean(),
    lastReportedAt: timestampSchema,
    expiresAt: timestampSchema,
    seatGuaranteed: z.literal(false),
    labelPtBr: z.string().min(1),
  }),
  z.object({
    level: z.literal("chart_estimate"),
    ruleVersion: z.string().min(1),
    chartModel: z.enum(["distance", "zone"]),
    distanceMiles: z.number().int().positive(),
    sourceUrl: httpsUrlSchema,
    checkedAt: civilDateSchema,
    seatGuaranteed: z.literal(false),
    labelPtBr: z.string().min(1),
  }),
]);

export const awardTransferPathSchema = z.object({
  bankId: programSchema,
  bankName: z.string().min(1),
  ratio: z.number().positive(),
  ratioLabel: z.string().min(1),
  pointsRequired: milesSchema,
  minPoints: z.number().int().positive().nullable(),
  verified: z.boolean(),
  sourceUrl: httpsUrlSchema,
  verifiedAt: civilDateSchema,
  note: z.string().optional(),
});

export const awardOfferV2Schema = z.object({
  id: z.string().min(1),
  origin: iataSchema,
  destination: iataSchema,
  departDate: civilDateSchema.nullable(),
  cabin: cabinSchema,
  program: programSchema,
  programName: z.string().min(1),
  pricingModel: awardPricingModelSchema,
  miles: milesSchema,
  milesRange: z.object({ min: milesSchema, max: milesSchema }).nullable(),
  taxesBrl: z.number().min(0).nullable(),
  operatingCarriers: z.array(z.string()),
  stops: z.number().int().min(0).nullable(),
  evidence: awardEvidenceSchema,
  transferPaths: z.array(awardTransferPathSchema),
  cpmReference: z.object({
    benchmarkBrl: z.number().positive(),
    estimatedMilesCostBrl: z.number().min(0),
    cashBaselineBrl: z.number().positive().nullable(),
    impliedCpmBrl: z.number().positive().nullable(),
    verdict: verdictSchema.nullable(),
  }),
  deepLink: httpsUrlSchema,
  warnings: z.array(z.string()),
});

const boolParam = z.preprocess((value) => {
  if (value === undefined || value === "") return true;
  if (typeof value === "boolean") return value;
  const normalized = String(value).trim().toLowerCase();
  if (["false", "0", "no", "nao"].includes(normalized)) return false;
  if (["true", "1", "yes", "sim"].includes(normalized)) return true;
  return value;
}, z.boolean());

const programListParam = z.preprocess((value) => {
  if (value === undefined || value === "") return undefined;
  const list = Array.isArray(value) ? value : String(value).split(",");
  const cleaned = list.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  return cleaned.length ? cleaned : undefined;
}, z.array(programSchema).max(12).optional());

export const awardSearchQuerySchema = z
  .object({
    origin: iataSchema,
    destination: iataSchema,
    departDate: civilDateSchema.optional(),
    cabin: cabinSchema.default("economy"),
    programs: programListParam,
    bank: programSchema.optional(),
    includeEstimates: boolParam,
  })
  .refine((query) => query.origin !== query.destination, {
    message: "Origem e destino devem ser diferentes.",
  });

export const awardSearchResponseSchema = z.object({
  version: z.literal("v2"),
  query: z.object({
    origin: iataSchema,
    destination: iataSchema,
    resolvedOrigins: z.array(iataSchema),
    resolvedDestinations: z.array(iataSchema),
    distanceMiles: z.number().int().positive().nullable(),
    originRegion: awardRegionSchema,
    destinationRegion: awardRegionSchema,
    departDate: civilDateSchema.nullable(),
    cabin: cabinSchema,
    bank: programSchema.nullable(),
    includeEstimates: z.boolean(),
  }),
  coverage: z.object({
    mode: z.enum(["mock", "live"]),
    liveAwardProvider: z.string().nullable(),
    liveObservationsCount: z.number().int().min(0),
    chartEstimatesCount: z.number().int().min(0),
    dynamicProgramsUncovered: z.array(programSchema),
    cashBaselineBrl: z.number().positive().nullable(),
    disclaimerPtBr: z.string().min(1),
  }),
  items: z.array(awardOfferV2Schema),
  generatedAt: timestampSchema,
});

export const awardOperatingPartnerSchema = z.object({
  airline: z.string().min(2).max(3),
  airlineName: z.string().min(1),
  evidence: z.enum(["oficial", "secundaria", "conflito"]),
  sourceUrl: httpsUrlSchema,
  checkedAt: civilDateSchema,
  note: z.string().optional(),
});

export const awardProgramPartnersResponseSchema = z.object({
  version: z.literal("v2"),
  program: z.object({
    id: programSchema,
    name: z.string().min(1),
    ownerAirline: z.string().nullable(),
    alliance: z.enum(["Star Alliance", "oneworld", "SkyTeam"]).nullable(),
    pricingModel: awardPricingModelSchema,
    benchmarkCpmBrl: z.number().positive(),
    officialUrl: httpsUrlSchema,
    howToRedeem: z.string().min(1),
    partnersReviewed: z.boolean(),
  }),
  transferBanks: z.array(
    z.object({
      bankId: programSchema,
      bankName: z.string().min(1),
      ratio: z.number().positive(),
      ratioLabel: z.string().min(1),
      minPoints: z.number().int().positive().nullable(),
      verified: z.boolean(),
      sourceUrl: httpsUrlSchema,
      verifiedAt: civilDateSchema,
      note: z.string().optional(),
    }),
  ),
  operatingPartners: z.array(awardOperatingPartnerSchema),
  disputedPartners: z.array(awardOperatingPartnerSchema),
  generatedAt: timestampSchema,
});

export type AwardEvidenceLevel = z.infer<typeof awardEvidenceLevelSchema>;
export type AwardPricingModel = z.infer<typeof awardPricingModelSchema>;
export type AwardRegion = z.infer<typeof awardRegionSchema>;
export type AwardEvidence = z.infer<typeof awardEvidenceSchema>;
export type AwardTransferPath = z.infer<typeof awardTransferPathSchema>;
export type AwardOfferV2 = z.infer<typeof awardOfferV2Schema>;
export type AwardSearchQuery = z.infer<typeof awardSearchQuerySchema>;
export type AwardSearchResponse = z.infer<typeof awardSearchResponseSchema>;
export type AwardProgramPartnersResponse = z.infer<typeof awardProgramPartnersResponseSchema>;
