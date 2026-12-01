import { z } from "zod";
import {
  cabinSchema,
  civilDateSchema,
  dealScoreValueSchema,
  milesSchema,
  modeSchema,
  programSchema,
  scoreCursorSchema,
  verdictSchema,
} from "../contracts";
import { isSupportedLocationToken } from "./regions";

const boolQuery = z.enum(["0", "1", "true", "false"]).transform((value) => value === "1" || value === "true");
const positiveDecimal = z.string().regex(/^\d+(?:\.\d+)?$/).transform(Number);
const unsignedInt = z.string().regex(/^\d+$/).transform(Number);

const locationTokenSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(isSupportedLocationToken, "Aeroporto, área metropolitana ou região inválida.");

const locationList = (max = 20) =>
  z
    .string()
    .transform((value) => [...new Set(value.split(",").map((entry) => entry.trim()).filter(Boolean))])
    .pipe(z.array(locationTokenSchema).min(1).max(max));

const programList = z
  .string()
  .transform((value) => [...new Set(value.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean))])
  .pipe(z.array(programSchema).min(1).max(30));

const validWindowDate = civilDateSchema.refine(
  (date) => date <= new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
  "Data fora da janela máxima de 365 dias.",
);

export const v1AvailabilityQuerySchema = z
  .object({
    origins: locationList(20).optional(),
    destinations: locationList(20).optional(),
    departFrom: validWindowDate.optional(),
    departTo: validWindowDate.optional(),
    cabin: cabinSchema.optional(),
    mode: modeSchema.default("award"),
    programs: programList.optional(),
    verdict: verdictSchema.optional(),
    region: z.string().regex(/^[a-z_]{1,32}$/).optional(),
    minDealScore: unsignedInt.pipe(dealScoreValueSchema).optional(),
    maxMiles: unsignedInt.pipe(milesSchema).optional(),
    directOnly: boolQuery.optional(),
    minSeats: unsignedInt.pipe(z.number().int().min(1).max(9)).optional(),
    userCpmCostBrl: positiveDecimal.pipe(z.number().positive().max(99_999_999.99)).optional(),
    limit: unsignedInt.pipe(z.number().int().min(1).max(100)).prefault("25"),
    cursor: scoreCursorSchema.optional(),
  })
  .refine((query) => !query.departFrom || !query.departTo || query.departFrom <= query.departTo, {
    message: "departFrom deve ser menor ou igual a departTo.",
  });

export const v1CalendarQuerySchema = z
  .object({
    origins: locationList(10),
    destinations: locationList(10),
    cabin: cabinSchema.optional(),
    programs: programList.optional(),
    departFrom: validWindowDate.optional(),
    departTo: validWindowDate.optional(),
    directOnly: boolQuery.optional(),
    minSeats: unsignedInt.pipe(z.number().int().min(1).max(9)).optional(),
    userCpmCostBrl: positiveDecimal.pipe(z.number().positive().max(99_999_999.99)).optional(),
  })
  .refine((query) => !query.departFrom || !query.departTo || query.departFrom <= query.departTo, {
    message: "departFrom deve ser menor ou igual a departTo.",
  });

export const v1RoutesQuerySchema = z.object({
  origins: locationList(20).optional(),
  destinations: locationList(20).optional(),
  cabin: cabinSchema.optional(),
  region: z.string().regex(/^[a-z_]{1,32}$/).optional(),
  limit: unsignedInt.pipe(z.number().int().min(1).max(200)).prefault("100"),
});

export type V1AvailabilityQuery = z.infer<typeof v1AvailabilityQuerySchema>;
export type V1CalendarQuery = z.infer<typeof v1CalendarQuerySchema>;
export type V1RoutesQuery = z.infer<typeof v1RoutesQuerySchema>;
