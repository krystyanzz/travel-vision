import { z } from "zod";
import {
  cabinSchema,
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

const entrySchema = z.object({
  id: z.string().optional(),
  origin: iataSchema.optional(),
  destination: iataSchema.optional(),
  date: civilDateSchema.optional(),
  departDate: civilDateSchema.optional(),
  program: z.string().min(1),
  miles: z.number().int().positive(),
  taxes: z.number().nonnegative().nullish(),
  taxesCurrency: z.string().length(3).nullish(),
  stops: z.number().int().nonnegative().nullish(),
  cabin: z.string().optional(),
  airline: z.string().nullish(),
  operatingCarriers: z.array(z.string()).optional(),
  flightNumbers: z.array(z.string()).optional(),
  durationMin: z.number().int().positive().nullish(),
  seatsAvailable: z.number().int().positive().nullish(),
  availability: z.enum(["confirmed", "cached", "unconfirmed"]).optional(),
  observedAt: z.string().optional(),
});

const responseSchema = z.object({
  origin: iataSchema.optional(),
  destination: iataSchema.optional(),
  date: civilDateSchema.optional(),
  results: z.array(entrySchema).optional(),
  data: z.array(entrySchema).optional(),
});

const CABIN_ALIAS: Record<string, Cabin> = {
  economy: "economy",
  economica: "economy",
  y: "economy",
  premium: "premium_economy",
  premium_economy: "premium_economy",
  w: "premium_economy",
  business: "business",
  executiva: "business",
  j: "business",
  first: "first",
  primeira: "first",
  f: "first",
};

function normalizeCabin(raw: string | undefined, fallback: Cabin): Cabin {
  if (!raw) return fallback;
  const key = raw.trim().toLowerCase();
  if (key in CABIN_ALIAS) return CABIN_ALIAS[key];
  const parsed = cabinSchema.safeParse(key);
  return parsed.success ? parsed.data : fallback;
}

function codes(value: string | string[]): string[] {
  return [...new Set((Array.isArray(value) ? value : value.split(",")).map((c) => c.trim().toUpperCase()).filter(Boolean))];
}

/**
 * Adaptador para a API B2B da EconoMilha (https://www.economilha.com/integracao-api),
 * cobrindo programas brasileiros (Smiles, LATAM Pass, Azul Fidelidade) e parceiros internacionais (TAP, AAdvantage).
 * Exige `ECONOMILHA_API_KEY` e `ECONOMILHA_BASE_URL` (HTTPS) emitidos na contratação.
 */
export class EconoMilhaProvider extends BaseAwardProvider {
  readonly id = "economilha";
  readonly compliance: ProviderComplianceMeta = {
    accessMethod: "partner_api",
    complianceStatus: "licensed_api",
    requiresUserCredentials: false,
    termsUrl: "https://www.economilha.com/integracao-api",
  };
  private readonly http: ProviderHttp;
  private readonly baseUrl: string | null;
  private readonly invalidProtocol: boolean;

  constructor(private readonly options: ProviderOptions & { baseUrl?: string }) {
    super();
    const raw = options.baseUrl?.trim() ?? "";
    let parsed: URL | null = null;
    try {
      if (raw) parsed = new URL(raw);
    } catch {
      parsed = null;
    }
    this.invalidProtocol = Boolean(raw) && (!parsed || parsed.protocol !== "https:");
    this.baseUrl = parsed && parsed.protocol === "https:" ? parsed.toString().replace(/\/+$/, "") : null;
    this.http = new ProviderHttp(this, { dailyLimit: 200, ...options, dailyResetOnExhaustion: true });
  }

  get isUsable(): boolean {
    return Boolean(this.options.apiKey?.trim()) && Boolean(this.baseUrl) && !this.invalidProtocol;
  }

  private headers(): RequestInit {
    return {
      headers: {
        Authorization: `Bearer ${this.options.apiKey ?? ""}`,
        Accept: "application/json",
      },
    };
  }

  private parseBody(
    body: unknown,
    fallback: { origin?: string; destination?: string; departDate?: string; cabin: Cabin },
  ): NormalizedAwardFare[] | null {
    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) return null;
    const rows = parsed.data.results ?? parsed.data.data;
    if (!rows) return null;

    const fares: NormalizedAwardFare[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const origin = row.origin ?? parsed.data.origin ?? fallback.origin;
      const destination = row.destination ?? parsed.data.destination ?? fallback.destination;
      const departDate = row.departDate ?? row.date ?? parsed.data.date ?? fallback.departDate;
      if (!origin || !destination || !departDate) return null;
      const program = canonicalAwardProgram(row.program);
      const cabin = normalizeCabin(row.cabin, fallback.cabin);
      const carriers = row.operatingCarriers?.length
        ? row.operatingCarriers.map((c) => c.trim().toUpperCase()).filter(Boolean)
        : row.airline
          ? row.airline.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean)
          : [];
      const sourceKey = row.id ?? `${origin}-${destination}-${departDate}-${program}-${cabin}-${row.miles}-${i}`;
      const fare = normalizedAwardFareSchema.safeParse({
        kind: "award",
        providerId: this.id,
        sourceKey,
        origin,
        destination,
        departDate,
        cabin,
        program,
        miles: row.miles,
        taxes:
          row.taxes != null
            ? { amount: row.taxes, currency: (row.taxesCurrency ?? "BRL").toUpperCase() }
            : undefined,
        operatingCarriers: carriers,
        flightNumbers: row.flightNumbers ?? [],
        stops: row.stops ?? undefined,
        durationMin: row.durationMin ?? undefined,
        seatsAvailable: row.seatsAvailable ?? undefined,
        availability: row.availability ?? "cached",
        isSynthetic: false,
        observedAt: row.observedAt ?? this.http.now().toISOString(),
      });
      if (!fare.success) return null;
      fares.push(fare.data);
    }
    return fares;
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.invalidProtocol) return this.http.error("POLICY_BLOCKED");
    if (!this.baseUrl || !this.options.apiKey?.trim()) return this.http.error("NOT_CONFIGURED");
    const url = new URL(`${this.baseUrl}/search`);
    url.search = new URLSearchParams({
      origin: query.origin,
      destination: query.destination,
      date: query.departDate,
      cabin: query.cabin,
    }).toString();

    const response = await this.http.get(url, this.headers(), query.tier);
    if ("status" in response) return response;
    const remaining = rateLimitRemaining(response.headers);
    const fares = this.parseBody(response.body, {
      origin: query.origin,
      destination: query.destination,
      departDate: query.departDate,
      cabin: query.cabin,
    });
    if (fares === null) return this.http.error("SCHEMA_MISMATCH", 1);
    return providerSuccess(this.id, this.http.now(), fares, 1, true, remaining);
  }

  async fetchExploreAwards(options: ExploreAwardOptions): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.invalidProtocol) return this.http.error("POLICY_BLOCKED");
    if (!this.baseUrl || !this.options.apiKey?.trim()) return this.http.error("NOT_CONFIGURED");
    const origins = codes(options.origin);
    const destinations =
      options.destination !== undefined && codes(options.destination).length
        ? codes(options.destination)
        : AWARD_RADAR_DESTINATIONS.filter((c) => !origins.includes(c));
    if (!origins.length) return this.http.error("SCHEMA_MISMATCH");

    const params = new URLSearchParams({
      origins: origins.join(","),
      destinations: destinations.join(","),
      limit: String(Math.min(Math.max(Math.trunc(options.limit ?? 100), 1), 250)),
    });
    if (options.cabin) params.set("cabin", options.cabin);
    if (options.departFrom) params.set("startDate", options.departFrom);
    if (options.departTo) params.set("endDate", options.departTo);

    const url = new URL(`${this.baseUrl}/explore`);
    url.search = params.toString();
    const response = await this.http.get(url, this.headers(), options.tier);
    if ("status" in response) return response;
    const remaining = rateLimitRemaining(response.headers);
    const fares = this.parseBody(response.body, { cabin: options.cabin ?? "economy" });
    if (fares === null) return this.http.error("SCHEMA_MISMATCH", 1);
    return providerSuccess(this.id, this.http.now(), fares, 1, false, remaining);
  }
}
