import { z } from "zod";
import { providerComplianceSchema, type NormalizedAwardFare, type NormalizedCashFare, type ProviderComplianceMeta,
  type ProviderErrorCode, type ProviderFailure, type ProviderFetchResult, type ProviderQuery } from "../contracts";
export type { ProviderFetchResult } from "../contracts";

export interface ProviderOptions {
  apiKey?: string;
  fetcher?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  dailyLimit?: number;
  requestsPerMinute?: number;
  budget?: ProviderBudget;
  dailyResetOnExhaustion?: boolean;
}

export interface ProviderBudget {
  take(providerId: string, now: Date, tier: number, dailyLimit: number, requestsPerMinute: number):
    Promise<{ errorCode: "RATE_LIMITED" | "QUOTA_EXCEEDED"; retryAfterSec: number } | null>;
  defer(providerId: string, until: Date): Promise<void>;
}

export function assertCompliance(provider: { compliance: ProviderComplianceMeta }): void {
  const meta = providerComplianceSchema.parse(provider.compliance);
  if (meta.accessMethod === "browser_automation" || meta.complianceStatus === "blocked") {
    throw new Error("Provedor bloqueado pela política de acesso.");
  }
}

export function providerFailure(providerId: string, now: Date, errorCode: ProviderErrorCode,
  apiCallsUsed = 0, retryAfterSec?: number): ProviderFailure {
  const retryable = !["AUTH_FAILED", "POLICY_BLOCKED", "NOT_CONFIGURED", "QUOTA_EXCEEDED"].includes(errorCode);
  return { status: "PROVIDER_ERROR", providerId, errorCode, retryable, retryAfterSec, apiCallsUsed,
    fetchedAt: now.toISOString(), message: "Fonte temporariamente indisponível." };
}

export function providerSuccess<T>(providerId: string, now: Date, fares: T[], apiCallsUsed: number,
  complete = true, rateLimitRemaining?: number): ProviderFetchResult<T> {
  const fields = { providerId, fetchedAt: now.toISOString(), apiCallsUsed, rateLimitRemaining };
  return fares.length ? { ...fields, status: "OK", fares, partial: !complete }
    : { ...fields, status: "NO_RESULTS", fares: [], complete };
}

export abstract class FlightProvider<T> {
  abstract readonly id: string;
  abstract readonly compliance: ProviderComplianceMeta;
  abstract fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<T>>;
}
export abstract class BaseAwardProvider extends FlightProvider<NormalizedAwardFare> {}
export abstract class BaseCashProvider extends FlightProvider<NormalizedCashFare> {}

const DAY_MS = 86_400_000;

class LocalProviderBudget implements ProviderBudget {
  private readonly state = new Map<string, { day: number; calls: number; recent: number[]; blockedUntil: number }>();

  async take(providerId: string, now: Date, tier: number, dailyLimit: number, requestsPerMinute: number) {
    const time = now.getTime();
    const day = Math.floor(time / DAY_MS);
    const state = this.state.get(providerId) ?? { day, calls: 0, recent: [], blockedUntil: 0 };
    this.state.set(providerId, state);
    if (state.day !== day) {
      state.day = day;
      state.calls = 0;
    }
    if (time < state.blockedUntil) {
      return { errorCode: "RATE_LIMITED" as const, retryAfterSec: Math.ceil((state.blockedUntil - time) / 1000) };
    }
    const limit = tier === 0 ? dailyLimit : Math.ceil(dailyLimit * 0.9);
    if (state.calls >= limit) {
      return { errorCode: "QUOTA_EXCEEDED" as const, retryAfterSec: Math.ceil(((day + 1) * DAY_MS - time) / 1000) };
    }
    state.recent = state.recent.filter(hit => time - hit < 60_000);
    if (state.recent.length >= requestsPerMinute) {
      return { errorCode: "RATE_LIMITED" as const, retryAfterSec: Math.ceil((state.recent[0] + 60_000 - time) / 1000) };
    }
    state.calls++;
    state.recent.push(time);
    return null;
  }

  async defer(providerId: string, until: Date) {
    const state = this.state.get(providerId);
    if (state) state.blockedUntil = Math.max(state.blockedUntil, until.getTime());
  }
}

function retryAfter(value: string | null, now: Date): number | undefined {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - now.getTime()) / 1000;
  return Number.isSafeInteger(Math.ceil(seconds)) ? Math.max(0, Math.ceil(seconds)) : undefined;
}

export function rateLimitRemaining(headers: Headers): number | undefined {
  const raw = headers.get("X-RateLimit-Remaining");
  return raw !== null && /^\d{1,9}$/.test(raw) ? Number(raw) : undefined;
}

export class ProviderHttp {
  readonly now: () => Date;
  private readonly budget: ProviderBudget;
  constructor(private readonly provider: { id: string; compliance: ProviderComplianceMeta },
    private readonly options: ProviderOptions) {
    this.now = options.now ?? (() => new Date());
    this.budget = options.budget ?? new LocalProviderBudget();
  }

  error(code: ProviderErrorCode, calls = 0, after?: number) {
    return providerFailure(this.provider.id, this.now(), code, calls, after);
  }

  async get(url: URL, init: RequestInit, tier = 2): Promise<
    { body: unknown; headers: Headers } | ProviderFailure
  > {
    try { assertCompliance(this.provider); }
    catch { return this.error("POLICY_BLOCKED"); }
    if (!this.options.apiKey) return this.error("NOT_CONFIGURED");
    if (url.protocol !== "https:") return this.error("POLICY_BLOCKED");
    const quota = await this.budget.take(this.provider.id, this.now(), tier, this.options.dailyLimit ?? 8,
      this.options.requestsPerMinute ?? 5);
    if (quota) return this.error(quota.errorCode, 0, quota.retryAfterSec);
    try {
      const response = await (this.options.fetcher ?? fetch)(url, { ...init, redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000) });
      const receivedAt = this.now();
      const after = retryAfter(response.headers.get("Retry-After"), receivedAt);
      const untilMidnight = this.options.dailyResetOnExhaustion && rateLimitRemaining(response.headers) === 0
        ? Math.ceil((DAY_MS - receivedAt.getTime() % DAY_MS) / 1000) : 0;
      const hold = Math.max(after ?? 0, untilMidnight, response.status === 429 && after === undefined ? 60 : 0);
      if (hold > 0 && (!response.ok || untilMidnight > 0)) {
        await this.budget.defer(this.provider.id, new Date(receivedAt.getTime() + hold * 1000));
      }
      if (!response.ok) {
        let code: ProviderErrorCode;
        if (response.status === 401 || response.status === 403) code = "AUTH_FAILED";
        else if (response.status === 429) code = "RATE_LIMITED";
        else if (response.status >= 500) code = "UPSTREAM_5XX";
        else if (response.status >= 400) code = "SCHEMA_MISMATCH";
        else code = "NETWORK_ERROR";
        const error = this.error(code, 1, hold || after);
        return code === "SCHEMA_MISMATCH" ? { ...error, retryable: false } : error;
      }
      const body: unknown = await response.json();
      return { body, headers: response.headers };
    } catch (error) {
      if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) return this.error("TIMEOUT", 1);
      if (error instanceof SyntaxError || error instanceof z.ZodError) return this.error("SCHEMA_MISMATCH", 1);
      return this.error("NETWORK_ERROR", 1);
    }
  }
}
