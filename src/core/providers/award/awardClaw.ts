import { z } from "zod";
import {
  civilDateSchema,
  iataSchema,
  normalizedAwardFareSchema,
  type Cabin,
  type NormalizedAwardFare,
  type ProviderComplianceMeta,
  type ProviderFetchResult,
  type ProviderQuery,
} from "../../contracts";
import { BaseAwardProvider, ProviderHttp, providerSuccess, rateLimitRemaining, type ProviderOptions } from "../base";
import { AWARD_RADAR_DESTINATIONS, canonicalAwardProgram, type ExploreAwardOptions } from "./seatsAero";

const BASE_URL = "https://www.awardclaw.com/api/v1/drops";

const dropDateSchema = z.object({
  date: civilDateSchema,
  miles: z.number().int().positive(),
  seats: z.number().int().nonnegative().nullish(),
  taxes_usd: z.number().nonnegative().nullish(),
  program: z.string().min(1),
  program_name: z.string().nullish(),
  airlines: z.string().nullish(),
  booking_url: z.string().nullish(),
});

const dropSchema = z.object({
  id: z.string().min(1),
  url: z.string().nullish(),
  origin: iataSchema,
  destination: iataSchema,
  cabin: z.enum(["Business", "First"]),
  airlines: z.string().nullish(),
  outbound: z.object({
    date_range: z.string().nullish(),
    dates: z.array(dropDateSchema),
  }),
  detected_at: z.string().nullish(),
  last_seen_at: z.string().nullish(),
});

const dropsResponseSchema = z.union([
  z.object({ drops: z.array(dropSchema) }),
  z.object({ data: z.array(dropSchema) }),
  z.array(dropSchema),
]);

function mapCabin(cabin: "Business" | "First"): Cabin {
  return cabin === "First" ? "first" : "business";
}

function codes(value: string | string[]): string[] {
  return [...new Set((Array.isArray(value) ? value : value.split(",")).map((c) => c.trim().toUpperCase()).filter(Boolean))];
}

/**
 * Adaptador para a AwardClaw API (OpenAPI 3.1.0: https://www.awardclaw.com/api/v1/openapi.json).
 * Cobre drops saver em Executiva e Primeira Classe com autenticação Bearer (`ac_live_*`).
 */
export class AwardClawProvider extends BaseAwardProvider {
  readonly id = "awardclaw";
  readonly compliance: ProviderComplianceMeta;
  private readonly http: ProviderHttp;
  private readonly policyBlocked: boolean;

  constructor(private readonly options: ProviderOptions & { environment?: string; productionApproved?: boolean }) {
    super();
    const approved = options.productionApproved ?? process.env.AWARDCLAW_PRODUCTION_APPROVED === "true";
    this.policyBlocked = (options.environment ?? process.env.NODE_ENV) === "production" && !approved;
    this.compliance = {
      accessMethod: "partner_api",
      complianceStatus: approved ? "licensed_api" : "personal_use_only",
      requiresUserCredentials: false,
      termsUrl: "https://www.awardclaw.com/developers",
    };
    this.http = new ProviderHttp(this, { dailyLimit: 200, ...options, dailyResetOnExhaustion: true });
  }

  get isUsable(): boolean {
    return Boolean(this.options.apiKey?.trim()) && !this.policyBlocked;
  }

  private headers(): RequestInit {
    return { headers: { Authorization: `Bearer ${this.options.apiKey ?? ""}` } };
  }

  private parseDrops(body: unknown, filter?: { departDate?: string; startDate?: string; endDate?: string; cabin?: Cabin }): NormalizedAwardFare[] | null {
    const parsed = dropsResponseSchema.safeParse(body);
    if (!parsed.success) return null;
    const drops = Array.isArray(parsed.data)
      ? parsed.data
      : "drops" in parsed.data
        ? parsed.data.drops
        : parsed.data.data;

    const fares = new Map<string, NormalizedAwardFare>();
    for (const drop of drops) {
      const dropCabin = mapCabin(drop.cabin);
      if (filter?.cabin && dropCabin !== filter.cabin) continue;
      const observedAt = drop.last_seen_at ?? drop.detected_at ?? this.http.now().toISOString();
      for (const d of drop.outbound.dates) {
        if (filter?.departDate && d.date !== filter.departDate) continue;
        if (filter?.startDate && d.date < filter.startDate) continue;
        if (filter?.endDate && d.date > filter.endDate) continue;
        const carriers = (d.airlines ?? drop.airlines ?? "")
          .split(",")
          .map((c) => c.trim().toUpperCase())
          .filter((c) => /^[A-Z0-9]{2}$/.test(c));
        const program = canonicalAwardProgram(d.program);
        const sourceKey = `${drop.id}:${d.date}:${program}`;
        const candidate = normalizedAwardFareSchema.safeParse({
          kind: "award",
          providerId: this.id,
          sourceKey,
          origin: drop.origin,
          destination: drop.destination,
          departDate: d.date,
          cabin: dropCabin,
          program,
          miles: d.miles,
          taxes: d.taxes_usd != null ? { amount: d.taxes_usd, currency: "USD" } : undefined,
          operatingCarriers: carriers,
          flightNumbers: [],
          seatsAvailable: d.seats && d.seats > 0 ? d.seats : undefined,
          availability: "cached",
          isSynthetic: false,
          observedAt,
        });
        if (!candidate.success) return null;
        fares.set(sourceKey, candidate.data);
      }
    }
    return [...fares.values()];
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.policyBlocked) return this.http.error("POLICY_BLOCKED");
    if (query.cabin !== "business" && query.cabin !== "first") {
      return providerSuccess(this.id, this.http.now(), [], 0, false);
    }
    const url = new URL(BASE_URL);
    url.search = new URLSearchParams({
      origin: query.origin,
      destination: query.destination,
      cabin: query.cabin === "first" ? "First" : "Business",
      limit: "50",
    }).toString();

    const response = await this.http.get(url, this.headers(), query.tier);
    if ("status" in response) return response;
    const remaining = rateLimitRemaining(response.headers);
    const fares = this.parseDrops(response.body, { departDate: query.departDate, cabin: query.cabin });
    if (fares === null) return this.http.error("SCHEMA_MISMATCH", 1);
    return providerSuccess(this.id, this.http.now(), fares, 1, true, remaining);
  }

  async fetchExploreAwards(options: ExploreAwardOptions): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.policyBlocked) return this.http.error("POLICY_BLOCKED");
    if (options.cabin && options.cabin !== "business" && options.cabin !== "first") {
      return providerSuccess(this.id, this.http.now(), [], 0, false);
    }
    const origins = codes(options.origin);
    const destinations =
      options.destination !== undefined && codes(options.destination).length
        ? codes(options.destination)
        : AWARD_RADAR_DESTINATIONS.filter((c) => !origins.includes(c));
    if (!origins.length || origins.some((c) => !iataSchema.safeParse(c).success)) {
      return this.http.error("SCHEMA_MISMATCH");
    }
    const params = new URLSearchParams({
      origin: origins.join(","),
      limit: String(Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 100)),
    });
    if (destinations.length === 1) params.set("destination", destinations[0]);
    if (options.cabin) params.set("cabin", options.cabin === "first" ? "First" : "Business");

    const url = new URL(BASE_URL);
    url.search = params.toString();
    const response = await this.http.get(url, this.headers(), options.tier);
    if ("status" in response) return response;
    const remaining = rateLimitRemaining(response.headers);
    const fares = this.parseDrops(response.body, {
      startDate: options.departFrom,
      endDate: options.departTo,
      cabin: options.cabin,
    });
    if (fares === null) return this.http.error("SCHEMA_MISMATCH", 1);
    const filtered = destinations.length > 1 ? fares.filter((f) => destinations.includes(f.destination)) : fares;
    return providerSuccess(this.id, this.http.now(), filtered, 1, false, remaining);
  }
}
