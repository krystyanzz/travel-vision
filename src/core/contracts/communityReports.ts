import { z } from "zod";
import { awardOfferV2Schema } from "./awards";
import { cabinSchema, civilDateSchema, iataSchema, programSchema, timestampSchema } from "./fares";

/**
 * Protocolo Comunitário Opt-In "Vi esse resgate" (`/api/v2/awards/reports`).
 *
 * LGPD: schema FECHADO (`.strict()`), sem texto livre, CPF, PNR/localizador, screenshot, URL ou credencial.
 * O colaborador nunca é identificado; apenas um HMAC rotacionável do cliente é persistido no servidor.
 */

export const COMMUNITY_MILES_MIN = 2_000;
export const COMMUNITY_MILES_MAX = 1_500_000;
export const COMMUNITY_TAXES_MAX_BRL = 15_000;
export const COMMUNITY_MAX_DAYS_AHEAD = 365;

export const communityQualifierSchema = z.enum(["club_discount", "promotion", "points_plus_cash"]);

const DAY_MS = 86_400_000;

/** Data civil "hoje" no fuso de referência do produto (America/Sao_Paulo). */
export function civilDateInSaoPaulo(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDaysCivil(civil: string, days: number): string {
  return new Date(Date.parse(`${civil}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

const communityReportCreateBaseSchema = z
  .object({
    origin: iataSchema,
    destination: iataSchema,
    departDate: civilDateSchema,
    cabin: cabinSchema,
    program: programSchema,
    miles: z.number().int().min(COMMUNITY_MILES_MIN).max(COMMUNITY_MILES_MAX),
    taxesBrl: z.number().finite().min(0).max(COMMUNITY_TAXES_MAX_BRL).optional(),
    operatingCarrier: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,3}$/)
      .optional(),
    stops: z.number().int().min(0).max(3).optional(),
    seatsObserved: z.number().int().min(1).max(9).optional(),
    qualifiers: z
      .array(communityQualifierSchema)
      .max(3)
      .refine((list) => new Set(list).size === list.length, { message: "Qualificadores repetidos." })
      .optional(),
  })
  .strict();

/**
 * Builds the closed create schema with an injectable clock (`departDate` must be within
 * [today, today + 365d] in America/Sao_Paulo).
 */
export function buildCommunityReportCreateSchema(now: () => Date = () => new Date()) {
  return communityReportCreateBaseSchema.superRefine((input, ctx) => {
    if (input.origin === input.destination) {
      ctx.addIssue({ code: "custom", path: ["destination"], message: "Origem e destino devem ser diferentes." });
    }
    const today = civilDateInSaoPaulo(now());
    if (input.departDate < today) {
      ctx.addIssue({ code: "custom", path: ["departDate"], message: "A data do voo não pode estar no passado." });
    } else if (input.departDate > addDaysCivil(today, COMMUNITY_MAX_DAYS_AHEAD)) {
      ctx.addIssue({ code: "custom", path: ["departDate"], message: "A data do voo deve estar nos próximos 365 dias." });
    }
  });
}

export const communityReportCreateSchema = buildCommunityReportCreateSchema();

/** Public projection of a stored report (never exposes reporter/receipt hashes). */
export const communityReportPublicSchema = z.object({
  id: z.uuid(),
  origin: iataSchema,
  destination: iataSchema,
  departDate: civilDateSchema,
  cabin: cabinSchema,
  program: programSchema,
  miles: z.number().int().min(COMMUNITY_MILES_MIN).max(COMMUNITY_MILES_MAX),
  taxesBrl: z.number().min(0).nullable(),
  operatingCarrier: z.string().nullable(),
  stops: z.number().int().min(0).max(3).nullable(),
  seatsObserved: z.number().int().min(1).max(9).nullable(),
  qualifiers: z.array(communityQualifierSchema),
  reportedAt: timestampSchema,
  expiresAt: timestampSchema,
});

export const communityReportCreateResponseSchema = z.object({
  version: z.literal("v2"),
  report: communityReportPublicSchema,
  receiptToken: z.string().min(32),
  deduplicated: z.boolean(),
  replayed: z.boolean(),
});

export const communityReportsQuerySchema = z
  .object({
    origin: iataSchema,
    destination: iataSchema,
    cabin: cabinSchema.optional(),
    departDate: civilDateSchema.optional(),
  })
  .refine((query) => query.origin !== query.destination, { message: "Origem e destino devem ser diferentes." });

export const communityReportsListResponseSchema = z.object({
  version: z.literal("v2"),
  query: z.object({
    origin: iataSchema,
    destination: iataSchema,
    cabin: cabinSchema.nullable(),
    departDate: civilDateSchema.nullable(),
  }),
  activeReportCount: z.number().int().min(0),
  items: z.array(awardOfferV2Schema),
  disclaimerPtBr: z.string().min(1),
  generatedAt: timestampSchema,
});

export const communityReportDeleteResponseSchema = z.object({
  version: z.literal("v2"),
  deleted: z.literal(true),
});

export type CommunityQualifier = z.infer<typeof communityQualifierSchema>;
export type CommunityReportCreateInput = z.infer<typeof communityReportCreateBaseSchema>;
export type CommunityReportPublic = z.infer<typeof communityReportPublicSchema>;
export type CommunityReportCreateResponse = z.infer<typeof communityReportCreateResponseSchema>;
export type CommunityReportsQuery = z.infer<typeof communityReportsQuerySchema>;
export type CommunityReportsListResponse = z.infer<typeof communityReportsListResponseSchema>;
export type CommunityReportDeleteResponse = z.infer<typeof communityReportDeleteResponseSchema>;
