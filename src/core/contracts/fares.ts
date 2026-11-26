import { z } from "zod";

export const iataSchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/);
export const cabinSchema = z.enum(["economy", "premium_economy", "business", "first"]);
export const fareKindSchema = z.enum(["cash", "award"]);
export const modeSchema = z.enum(["cash", "award", "both"]);
export const availabilitySchema = z.enum(["confirmed", "cached", "unconfirmed", "historical", "mock"]);
export const civilDateSchema = z.iso.date().refine(value => !value.startsWith("0000-"));
export const timestampSchema = z.iso.datetime({ offset: true });
export const programSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9_]{1,64}$/);
export const moneySchema = z.object({ amount: z.number().min(0).max(9_999_999_999.99), currency: z.string().regex(/^[A-Z]{3}$/) });
export const milesSchema = z.number().int().positive().max(2_147_483_647);
export const httpsUrlSchema = z.url({ protocol: /^https$/ });

const fareFields = {
  providerId: z.string().min(1),
  sourceKey: z.string().min(1),
  origin: iataSchema,
  destination: iataSchema,
  departDate: civilDateSchema,
  returnDate: civilDateSchema.optional(),
  departAt: timestampSchema.optional(),
  arriveAt: timestampSchema.optional(),
  cabin: cabinSchema,
  operatingCarriers: z.array(z.string()),
  flightNumbers: z.array(z.string()),
  stops: z.number().int().min(0).max(32767).optional(),
  durationMin: z.number().int().positive().optional(),
  seatsAvailable: z.number().int().min(0).max(32767).optional(),
  availability: availabilitySchema,
  isSynthetic: z.boolean(),
  observedAt: timestampSchema,
  expiresAt: timestampSchema.optional(),
  mixedCabinMainLegEconomy: z.boolean().optional(),
  seller: z.string().optional(),
  deepLink: httpsUrlSchema.optional(),
};

export const normalizedCashFareSchema = z.object({ ...fareFields, kind: z.literal("cash"),
  price: moneySchema.refine(price => price.amount > 0) });
export const normalizedAwardFareSchema = z.object({ ...fareFields, kind: z.literal("award"),
  program: programSchema, miles: milesSchema, taxes: moneySchema.optional() });
export const normalizedFareSchema = z.discriminatedUnion("kind", [normalizedCashFareSchema, normalizedAwardFareSchema])
  .refine(fare => fare.isSynthetic === (fare.availability === "mock"));
export const fxQuoteSchema = z.object({ sell: z.number().positive(), quotedAt: timestampSchema, sourceId: z.literal("bcb-ptax"),
  isSynthetic: z.literal(true).optional() });
export const fxRatesSchema = z.record(z.string(), fxQuoteSchema);
export const priceHistoryPointSchema = z.object({
  observedAt: timestampSchema, cashBrl: z.number().nullable(), miles: milesSchema.nullable(),
  taxesBrl: z.number().nullable(), dealScore: z.number().int().min(0).max(100).nullable(),
});
export type Cabin = z.infer<typeof cabinSchema>;
export type FareKind = z.infer<typeof fareKindSchema>;
export type Money = z.infer<typeof moneySchema>;
export type NormalizedCashFare = z.infer<typeof normalizedCashFareSchema>;
export type NormalizedAwardFare = z.infer<typeof normalizedAwardFareSchema>;
export type NormalizedFare = z.infer<typeof normalizedFareSchema>;
export type FxQuote = z.infer<typeof fxQuoteSchema>;
export type FxRates = z.infer<typeof fxRatesSchema>;
export type PriceHistoryPoint = z.infer<typeof priceHistoryPointSchema>;
