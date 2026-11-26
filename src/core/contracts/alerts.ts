import { z } from "zod";
import { cabinSchema, civilDateSchema, iataSchema, milesSchema, modeSchema, programSchema, timestampSchema } from "./fares";
import { dealScoreValueSchema, verdictSchema } from "./cpm";

export const MAX_ALERT_ROUTE_PAIRS = 20;
export const MAX_ACTIVE_ALERTS = 10;
export const withinAlertRouteLimit = (draft: { originIatas: string[]; destinationIatas: string[] }) =>
  draft.originIatas.length * draft.destinationIatas.length <= MAX_ALERT_ROUTE_PAIRS;

const alertPreferences = {
  maxCashBrl: z.number().min(0.01).max(9_999_999_999.99).nullable().optional(),
  maxMiles: milesSchema.nullable().optional(),
  minCpmBrl: z.number().min(0.01).max(99_999_999.99).nullable().optional(),
  userCpmCostBrl: z.number().min(0.01).max(99_999_999.99).nullable().optional(),
  minDealScore: dealScoreValueSchema,
  verdictFilter: z.array(verdictSchema).max(3),
  directOnly: z.boolean(),
  minSeats: z.number().int().min(1).max(9),
  cooldownSeconds: z.number().int().min(900).max(2_147_483_647),
  isActive: z.boolean(),
};

const alertDraftObject = z.strictObject({
  name: z.string().trim().min(1).max(150),
  originIatas: z.array(iataSchema).min(1).max(10),
  destinationIatas: z.array(iataSchema).min(1).max(10),
  departFrom: civilDateSchema, departTo: civilDateSchema,
  cabins: z.array(cabinSchema).min(1).max(4).default(["economy"]),
  mode: modeSchema.default("both"),
  programs: z.array(programSchema).max(30).default([]),
  ...alertPreferences,
  minDealScore: alertPreferences.minDealScore.default(70),
  verdictFilter: alertPreferences.verdictFilter.default([]),
  directOnly: alertPreferences.directOnly.default(false),
  minSeats: alertPreferences.minSeats.default(1),
  cooldownSeconds: alertPreferences.cooldownSeconds.default(86400),
  isActive: alertPreferences.isActive.default(true),
});
export const parsedAlertDraftSchema = alertDraftObject.refine(draft =>
  withinAlertRouteLimit(draft) && draft.departFrom <= draft.departTo && draft.originIatas.some(origin => draft.destinationIatas.some(dest => origin !== dest)));
export const ParsedAlertDraftSchema = parsedAlertDraftSchema;
export const createAlertSchema = z.preprocess(value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const { origins, destinations, ...rest } = value as Record<string, unknown>;
  return { ...rest, originIatas: rest.originIatas ?? origins, destinationIatas: rest.destinationIatas ?? destinations };
}, parsedAlertDraftSchema);
export const patchAlertSchema = z.strictObject({
  name: alertDraftObject.shape.name, ...alertPreferences,
}).partial().refine(patch => Object.keys(patch).length > 0);
export const alertRuleSchema = alertDraftObject.extend({
  id: z.string(), publicId: z.uuid(), ownerId: z.uuid(), telegramLinkId: z.string(),
  lastTriggeredAt: timestampSchema.nullable(), createdAt: timestampSchema, updatedAt: timestampSchema,
});
export const notificationPayloadSchema = z.object({
  alertRuleId: z.string(), telegramLinkId: z.string(), fareSnapshotId: z.string(), ownerId: z.uuid(),
  dedupeKey: z.string(), price: z.number().positive(), dealScore: dealScoreValueSchema, verdict: verdictSchema,
  reason: z.enum(["new", "price_drop"]),
});
export type AlertRuleDTO = z.infer<typeof alertRuleSchema>;
export type ParsedAlertDraft = z.infer<typeof parsedAlertDraftSchema>;
export type AlertPatch = z.infer<typeof patchAlertSchema>;
export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;
