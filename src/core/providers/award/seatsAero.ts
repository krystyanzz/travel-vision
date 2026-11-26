import { z } from "zod";
import { civilDateSchema, iataSchema, normalizedAwardFareSchema, type NormalizedAwardFare, type ProviderComplianceMeta,
  type ProviderFetchResult, type ProviderQuery } from "../../contracts";
import { BaseAwardProvider, ProviderHttp, providerSuccess, rateLimitRemaining, type ProviderOptions } from "../base";

const prefixes = { economy: "Y", premium_economy: "W", business: "J", first: "F" } as const;
const amount = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/).transform(Number)]);
const summary = z.looseObject({
  ID: z.string().min(1), Route: z.object({ OriginAirport: iataSchema, DestinationAirport: iataSchema }),
  Date: civilDateSchema, Source: z.string().min(1), TaxesCurrency: z.string().nullish(),
  UpdatedAt: z.iso.datetime({ offset: true }).optional(),
});
const pageSchema = z.object({
  data: z.array(summary), hasMore: z.boolean().optional(), cursor: z.number().int().optional(),
});
const availableSchema = z.object({ miles: amount, taxes: amount.nullish(), seats: amount.nullish(),
  currency: z.string().nullish(), direct: z.boolean().nullish(), airlines: z.string().nullish() });
const programAliases: Record<string, string> = { azul: "azul_fidelidade", latam: "latam_pass" };

export class SeatsAeroProvider extends BaseAwardProvider {
  readonly id = "seats_aero";
  readonly compliance: ProviderComplianceMeta;
  private readonly http: ProviderHttp;
  private readonly policyBlocked: boolean;

  constructor(private readonly options: ProviderOptions & { environment?: string; productionApproved?: boolean }) {
    super();
    const approved = options.productionApproved ?? process.env.SEATS_AERO_PRODUCTION_APPROVED === "true";
    this.policyBlocked = (options.environment ?? process.env.NODE_ENV) === "production" && !approved;
    this.compliance = { accessMethod: "partner_api", complianceStatus: approved ? "licensed_api" : "personal_use_only",
      requiresUserCredentials: false, termsUrl: "https://seats.aero/terms" };
    this.http = new ProviderHttp(this, { dailyLimit: 200, ...options, dailyResetOnExhaustion: true });
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.policyBlocked) return this.http.error("POLICY_BLOCKED");
    const url = new URL("https://seats.aero/partnerapi/search");
    url.search = new URLSearchParams({ origin_airport: query.origin, destination_airport: query.destination,
      start_date: query.departDate, end_date: query.departDate, cabins: query.cabin, take: "100" }).toString();
    const fares = new Map<string, NormalizedAwardFare>();
    const prefix = prefixes[query.cabin];
    let calls = 0;
    let skip = 0;
    let complete = false;
    let remaining: number | undefined;
    for (let page = 0; page < 4; page++) {
      const response = await this.http.get(url, { headers: { "Partner-Authorization": this.options.apiKey ?? "" } }, query.tier);
      if ("status" in response) return { ...response, apiCallsUsed: calls + response.apiCallsUsed };
      calls++;
      remaining = rateLimitRemaining(response.headers);
      const parsed = pageSchema.safeParse(response.body);
      if (!parsed.success) return this.http.error("SCHEMA_MISMATCH", calls);
      for (const row of parsed.data.data) {
        if (row.Date !== query.departDate || row.Route.OriginAirport !== query.origin || row.Route.DestinationAirport !== query.destination) {
          return this.http.error("SCHEMA_MISMATCH", calls);
        }
        const available = z.boolean().safeParse(row[prefix + "Available"]);
        if (!available.success) return this.http.error("SCHEMA_MISMATCH", calls);
        if (!available.data) continue;
        const details = availableSchema.safeParse({ miles: row[prefix + "MileageCost"], taxes: row[prefix + "TotalTaxes"],
          seats: row[prefix + "RemainingSeats"], direct: row[prefix + "Direct"], airlines: row[prefix + "Airlines"],
          currency: row[prefix + "TaxesCurrency"] ?? row.TaxesCurrency });
        if (!details.success) return this.http.error("SCHEMA_MISMATCH", calls);
        const { miles, taxes, seats, direct, airlines, currency } = details.data;
        const source = row.Source.toLowerCase();
        const fare = normalizedAwardFareSchema.safeParse({
          kind: "award", providerId: this.id, sourceKey: row.ID,
          origin: query.origin, destination: query.destination, departDate: query.departDate, cabin: query.cabin,
          program: Object.hasOwn(programAliases, source) ? programAliases[source] : source,
          miles, taxes: taxes != null && currency ? { amount: taxes / 100, currency: currency.toUpperCase() } : undefined,
          operatingCarriers: airlines?.split(",").map(code => code.trim()).filter(Boolean) ?? [],
          flightNumbers: [], stops: direct ? 0 : undefined, seatsAvailable: seats ?? undefined,
          availability: "cached", isSynthetic: false, observedAt: row.UpdatedAt ?? this.http.now().toISOString(),
        });
        if (!fare.success) return this.http.error("SCHEMA_MISMATCH", calls);
        fares.set(row.ID, fare.data);
      }
      complete = parsed.data.hasMore === false;
      const firstCursor = url.searchParams.get("cursor") ?? parsed.data.cursor?.toString();
      if (complete || remaining === 0 || !parsed.data.hasMore || !firstCursor || !parsed.data.data.length) break;
      skip += parsed.data.data.length;
      url.searchParams.set("cursor", firstCursor);
      url.searchParams.set("skip", String(skip));
    }
    return providerSuccess(this.id, this.http.now(), [...fares.values()], calls, complete, remaining);
  }
}
