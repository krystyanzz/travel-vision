import { isBookableCivilDate, salesEnd } from "../search/query";
import { airport, METRO_AREAS } from "../airportsDb";
import { z } from "zod";
import { availabilitySchema, cabinSchema, civilDateSchema, fareKindSchema, fxRatesSchema, iataSchema, milesSchema,
  modeSchema, priceHistoryPointSchema, programSchema, timestampSchema } from "./fares";
import { dealScoreValueSchema, scoringResultSchema, verdictSchema } from "./cpm";
import { providerStatusSchema } from "./providers";

export const sqlIdSchema = z.string().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= "9223372036854775807");
export const scoreCursorSchema = z.string().regex(/^(?:100|[1-9]?\d):[1-9]\d{0,18}$/)
  .refine(value => sqlIdSchema.safeParse(value.split(":")[1]).success);
const boolQuery = z.enum(["0", "1", "true", "false"]).transform(value => value === "1" || value === "true");
const list = <T extends z.ZodType<string, string>>(schema: T, max: number) =>
  z.string().transform(value => [...new Set(value.split(",").map(entry => entry.trim()))]).pipe(z.array(schema).max(max));
const positiveDecimal = z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number);
const unsignedInt = z.string().regex(/^\d+$/).transform(Number);
const knownAirport = iataSchema.refine(code => airport(code) !== undefined);
const exploreDate = civilDateSchema.refine((date) => {
  const now = new Date();
  const floorUtc = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  return date >= floorUtc && (isBookableCivilDate(date, now) || date <= salesEnd(now));
});
const explorePlaces = list(iataSchema, 20)
  .transform(codes => [...new Set(codes.flatMap(code => METRO_AREAS[code]?.airports ?? [code]))])
  .pipe(z.array(knownAirport).max(20));

export const exploreQuerySchema = z.object({
  origins: explorePlaces.optional(), destinations: explorePlaces.optional(),
  departFrom: exploreDate.optional(), departTo: exploreDate.optional(),
  cabin: cabinSchema.optional(), mode: modeSchema.default("both"),
  programs: list(programSchema, 30).optional(), verdict: verdictSchema.optional(),
  region: z.string().regex(/^[a-z_]{1,32}$/).optional(),
  minDealScore: unsignedInt.pipe(dealScoreValueSchema).optional(),
  maxMiles: unsignedInt.pipe(milesSchema).optional(), directOnly: boolQuery.optional(),
  minSeats: unsignedInt.pipe(z.number().int().min(1).max(9)).optional(),
  userCpmCostBrl: positiveDecimal.pipe(z.number().positive().max(99_999_999.99)).optional(),
  limit: unsignedInt.pipe(z.number().int().min(1).max(100)).prefault("25"),
  cursor: scoreCursorSchema.optional(), simulateError: boolQuery.optional(),
}).refine(query => !query.departFrom || !query.departTo || query.departFrom <= query.departTo);
export const alertListQuerySchema = z.object({
  limit: unsignedInt.pipe(z.number().int().min(1).max(100)).prefault("20"), cursor: sqlIdSchema.optional(),
});
export const fareItemSchema = scoringResultSchema.extend({
  id: z.union([z.number().int().positive(), sqlIdSchema]),
  kind: fareKindSchema, providerId: z.string(), isSynthetic: z.boolean(), availability: availabilitySchema,
  origin: iataSchema, destination: iataSchema, departDate: civilDateSchema, returnDate: civilDateSchema.optional(),
  departAt: timestampSchema.optional(), arriveAt: timestampSchema.optional(),
  cabin: cabinSchema, program: programSchema.optional(), programName: z.string().optional(),
  operatingCarriers: z.array(z.string()), flightNumbers: z.array(z.string()),
  stops: z.number().int().optional(), durationMin: z.number().int().optional(), seatsAvailable: z.number().int().optional(),
  deepLink: z.string().optional(), observedAt: timestampSchema,
  priceHistory: z.array(priceHistoryPointSchema),
});
const providerState = z.object({ providerId: z.string().nullable(), lastStatus: providerStatusSchema.nullable() });
export const cacheInfoSchema = z.object({
  status: z.enum(["fresh", "stale", "miss"]), cacheAgeSec: z.number().int().nonnegative().nullable(),
  updatedAt: timestampSchema.nullable(), providerStatus: providerStatusSchema.nullable(),
  isSynthetic: z.boolean(), errorMessage: z.string().optional(),
  cashUpdatedAt: timestampSchema.nullable(), awardUpdatedAt: timestampSchema.nullable(),
  nextRefreshAt: timestampSchema.nullable(), refreshQueued: z.boolean(),
  providerStates: z.object({ cash: providerState, award: providerState }),
});
/** Metadados públicos das fontes ativas (nunca contém chaves, URLs ou segredos). */
export const providerCapabilitiesSchema = z.object({
  mode: z.enum(["mock", "live"]),
  awardLive: z.boolean(), premiumCashLive: z.boolean(), economyCashLive: z.boolean(),
  activeAwardProvider: z.string().nullable(), activeCashProviders: z.array(z.string()),
});
export const paginationSchema = z.object({ limit: z.number().int().positive(), nextCursor: z.string().nullable(), hasMore: z.boolean() });
export const exploreResponseSchema = z.object({
  minimumRelaxed: z.boolean().optional(),
  query: z.record(z.string(), z.unknown()), items: z.array(fareItemSchema), cache: cacheInfoSchema,
  fx: fxRatesSchema, pagination: paginationSchema, generatedAt: timestampSchema,
  capabilities: providerCapabilitiesSchema.optional(),
});
export const errorResponseSchema = z.object({ error: z.object({
  code: z.enum(["VALIDATION_ERROR", "NOT_FOUND", "UNAUTHORIZED", "QUOTA_EXCEEDED", "RATE_LIMITED", "PROVIDER_ERROR", "INTERNAL_ERROR"]),
  message: z.string(), retryAfterSec: z.number().int().optional(), details: z.unknown().optional(),
}) });
export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>;
export type ExploreQuery = z.infer<typeof exploreQuerySchema>;
export type ExploreResponse = z.infer<typeof exploreResponseSchema>;
export type FareItem = z.infer<typeof fareItemSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
