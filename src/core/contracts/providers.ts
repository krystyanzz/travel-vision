import { z } from "zod";
import { cabinSchema, civilDateSchema, iataSchema, timestampSchema } from "./fares";

export const providerStatusSchema = z.enum(["OK", "NO_RESULTS", "PROVIDER_ERROR"]);
export const providerErrorCodeSchema = z.enum(["AUTH_FAILED", "RATE_LIMITED", "QUOTA_EXCEEDED", "TIMEOUT",
  "UPSTREAM_5XX", "NETWORK_ERROR", "SCHEMA_MISMATCH", "POLICY_BLOCKED", "NOT_CONFIGURED"]);
export const providerQuerySchema = z.object({
  origin: iataSchema, destination: iataSchema, departDate: civilDateSchema, cabin: cabinSchema,
  tier: z.number().int().min(0).max(3).optional(),
});
export const providerComplianceSchema = z.object({
  accessMethod: z.enum(["partner_api", "hosted_api", "mock", "browser_automation"]),
  complianceStatus: z.enum(["licensed_api", "personal_use_only", "mock_only", "blocked"]),
  requiresUserCredentials: z.literal(false),
  termsUrl: z.url({ protocol: /^https$/ }),
});
const resultFields = {
  providerId: z.string(), apiCallsUsed: z.number().int().nonnegative(), fetchedAt: timestampSchema,
};
export const providerFailureSchema = z.object({
  ...resultFields, status: z.literal("PROVIDER_ERROR"), errorCode: providerErrorCodeSchema, message: z.string(),
  retryable: z.boolean(), retryAfterSec: z.number().int().nonnegative().optional(),
});
export function providerFetchResultSchema<T extends z.ZodType>(fare: T) {
  return z.discriminatedUnion("status", [
    z.object({ ...resultFields, status: z.literal("OK"), fares: z.array(fare).min(1), partial: z.boolean(),
      rateLimitRemaining: z.number().int().nonnegative().optional() }),
    z.object({ ...resultFields, status: z.literal("NO_RESULTS"), fares: z.tuple([]), complete: z.boolean(),
      rateLimitRemaining: z.number().int().nonnegative().optional(), note: z.string().optional() }),
    providerFailureSchema,
  ]);
}
export type ProviderFetchResult<T> = z.infer<ReturnType<typeof providerFetchResultSchema<z.ZodType<T>>>>;
export type ProviderQuery = z.infer<typeof providerQuerySchema>;
export type ProviderStatus = z.infer<typeof providerStatusSchema>;
export type ProviderErrorCode = z.infer<typeof providerErrorCodeSchema>;
export type ProviderFailure = z.infer<typeof providerFailureSchema>;
export type ProviderComplianceMeta = z.infer<typeof providerComplianceSchema>;
