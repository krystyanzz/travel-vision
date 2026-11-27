import { z } from "zod";
import { civilDateSchema, iataSchema, normalizedAwardFareSchema, type Cabin, type NormalizedAwardFare,
  type ProviderComplianceMeta, type ProviderFetchResult, type ProviderQuery } from "../../contracts";
import { BaseAwardProvider, ProviderHttp, providerSuccess, rateLimitRemaining, type ProviderOptions } from "../base";

const prefixes = { economy: "Y", premium_economy: "W", business: "J", first: "F" } as const;
/** Nome de cabine aceito pelo parâmetro `cabins` da Seats.aero Partner API. */
const seatsCabins: Record<Cabin, string> = { economy: "economy", premium_economy: "premium", business: "business", first: "first" };
const CABINS = Object.keys(prefixes) as Cabin[];
const amount = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/).transform(Number)]);
const summary = z.looseObject({
  ID: z.string().min(1), Route: z.object({ OriginAirport: iataSchema, DestinationAirport: iataSchema }),
  Date: civilDateSchema, Source: z.string().min(1), TaxesCurrency: z.string().nullish(),
  UpdatedAt: z.iso.datetime({ offset: true }).optional(),
});
type AvailabilityRow = z.infer<typeof summary>;
const pageSchema = z.object({
  data: z.array(summary), hasMore: z.boolean().optional(), cursor: z.number().int().optional(),
});
const availableSchema = z.object({ miles: amount, taxes: amount.nullish(), seats: amount.nullish(),
  currency: z.string().nullish(), direct: z.boolean().nullish(), airlines: z.string().nullish() });

/** Slugs da Seats.aero normalizados para os programas canônicos do motor de CPM. */
const programAliases: Record<string, string> = {
  azul: "azul_fidelidade", latam: "latam_pass", american: "aadvantage", flying_blue: "flyingblue",
  virgin_atlantic: "virginatlantic", tap: "tap",
};

/** Radar padrão de destinos internacionais quando a busca não informa destino. */
export const AWARD_RADAR_DESTINATIONS = ["LIS", "MAD", "CDG", "LHR", "FCO", "FRA", "AMS", "MIA", "MCO", "JFK",
  "SCL", "EZE", "DOH", "DXB"] as const;

const DAY_MS = 86_400_000;

export interface ExploreAwardOptions {
  /** Um aeroporto IATA (ou lista separada por vírgula). */
  origin: string;
  /** Um ou mais destinos; omitido usa o radar padrão de destinos internacionais. */
  destination?: string | string[];
  cabin?: Cabin;
  departFrom?: string;
  departTo?: string;
  limit?: number;
  tier?: number;
}

export function canonicalAwardProgram(source: string): string {
  const slug = source.trim().toLowerCase();
  return Object.hasOwn(programAliases, slug) ? programAliases[slug] : slug;
}

const codes = (value: string | string[]) =>
  [...new Set((Array.isArray(value) ? value : value.split(",")).map(code => code.trim().toUpperCase()).filter(Boolean))];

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

  /** `true` quando há chave configurada e a política de uso permite chamadas reais neste ambiente. */
  get isUsable(): boolean {
    return Boolean(this.options.apiKey?.trim()) && !this.policyBlocked;
  }

  private headers() {
    return { headers: { "Partner-Authorization": this.options.apiKey ?? "" } };
  }

  /** Converte uma linha de disponibilidade em tarifa normalizada para a cabine pedida (ou `null` se indisponível). */
  private mapCabin(row: AvailabilityRow, cabin: Cabin): NormalizedAwardFare | null | "invalid" {
    const prefix = prefixes[cabin];
    const available = z.boolean().safeParse(row[prefix + "Available"]);
    if (!available.success) return "invalid";
    if (!available.data) return null;
    const details = availableSchema.safeParse({ miles: row[prefix + "MileageCost"], taxes: row[prefix + "TotalTaxes"],
      seats: row[prefix + "RemainingSeats"], direct: row[prefix + "Direct"], airlines: row[prefix + "Airlines"],
      currency: row[prefix + "TaxesCurrency"] ?? row.TaxesCurrency });
    if (!details.success) return "invalid";
    const { miles, taxes, seats, direct, airlines, currency } = details.data;
    if (miles <= 0) return null;
    const fare = normalizedAwardFareSchema.safeParse({
      kind: "award", providerId: this.id, sourceKey: row.ID + ":" + prefix,
      origin: row.Route.OriginAirport, destination: row.Route.DestinationAirport, departDate: row.Date, cabin,
      program: canonicalAwardProgram(row.Source), miles,
      // A Partner API devolve taxas em centavos inteiros: a conversão para decimal acontece aqui, na borda.
      taxes: taxes != null && currency ? { amount: taxes / 100, currency: currency.toUpperCase() } : undefined,
      operatingCarriers: airlines?.split(",").map(code => code.trim()).filter(Boolean) ?? [],
      flightNumbers: [], stops: direct ? 0 : undefined,
      // A Seats.aero usa 0 para "quantidade desconhecida": nunca exibimos como 0 assentos confirmados.
      seatsAvailable: seats && seats > 0 ? seats : undefined,
      availability: "cached", isSynthetic: false, observedAt: row.UpdatedAt ?? this.http.now().toISOString(),
    });
    return fare.success ? fare.data : "invalid";
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.policyBlocked) return this.http.error("POLICY_BLOCKED");
    const url = new URL("https://seats.aero/partnerapi/search");
    url.search = new URLSearchParams({ origin_airport: query.origin, destination_airport: query.destination,
      start_date: query.departDate, end_date: query.departDate, cabins: seatsCabins[query.cabin], take: "100" }).toString();
    const fares = new Map<string, NormalizedAwardFare>();
    let calls = 0;
    let skip = 0;
    let complete = false;
    let remaining: number | undefined;
    for (let page = 0; page < 4; page++) {
      const response = await this.http.get(url, this.headers(), query.tier);
      if ("status" in response) return { ...response, apiCallsUsed: calls + response.apiCallsUsed };
      calls++;
      remaining = rateLimitRemaining(response.headers);
      const parsed = pageSchema.safeParse(response.body);
      if (!parsed.success) return this.http.error("SCHEMA_MISMATCH", calls);
      for (const row of parsed.data.data) {
        if (row.Date !== query.departDate || row.Route.OriginAirport !== query.origin || row.Route.DestinationAirport !== query.destination) {
          return this.http.error("SCHEMA_MISMATCH", calls);
        }
        const fare = this.mapCabin(row, query.cabin);
        if (fare === "invalid") return this.http.error("SCHEMA_MISMATCH", calls);
        if (fare) fares.set(row.ID, fare);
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

  /**
   * Radar de disponibilidade em milhas (Cached Search) para uma janela de datas: uma única chamada
   * cobre várias rotas, datas e todas as cabines (Y/W/J/F), respeitando a cota diária do provedor.
   */
  async fetchExploreAwards(options: ExploreAwardOptions): Promise<ProviderFetchResult<NormalizedAwardFare>> {
    if (this.policyBlocked) return this.http.error("POLICY_BLOCKED");
    const origins = codes(options.origin);
    const destinations = options.destination !== undefined && codes(options.destination).length
      ? codes(options.destination)
      : AWARD_RADAR_DESTINATIONS.filter(code => !origins.includes(code));
    if (!origins.length || origins.some(code => !iataSchema.safeParse(code).success)
      || destinations.some(code => !iataSchema.safeParse(code).success)) return this.http.error("SCHEMA_MISMATCH");
    const now = this.http.now();
    const startDate = options.departFrom ?? now.toISOString().slice(0, 10);
    const endDate = options.departTo ?? new Date(Date.parse(startDate + "T00:00:00Z") + 90 * DAY_MS).toISOString().slice(0, 10);
    const take = Math.min(Math.max(Math.trunc(options.limit ?? 250), 1), 1000);
    const params = new URLSearchParams({ origin_airport: origins.join(","), destination_airport: destinations.join(","),
      start_date: startDate, end_date: endDate, take: String(take) });
    if (options.cabin) params.set("cabins", seatsCabins[options.cabin]);
    const url = new URL("https://seats.aero/partnerapi/search");
    url.search = params.toString();

    const response = await this.http.get(url, this.headers(), options.tier);
    if ("status" in response) return response;
    const remaining = rateLimitRemaining(response.headers);
    const parsed = pageSchema.safeParse(response.body);
    if (!parsed.success) return this.http.error("SCHEMA_MISMATCH", 1);
    const cabins = options.cabin ? [options.cabin] : CABINS;
    const fares = new Map<string, NormalizedAwardFare>();
    for (const row of parsed.data.data) {
      if (!origins.includes(row.Route.OriginAirport) || !destinations.includes(row.Route.DestinationAirport)
        || row.Date < startDate || row.Date > endDate) {
        return this.http.error("SCHEMA_MISMATCH", 1);
      }
      for (const cabin of cabins) {
        const fare = this.mapCabin(row, cabin);
        if (fare === "invalid") return this.http.error("SCHEMA_MISMATCH", 1);
        if (fare) fares.set(fare.sourceKey, fare);
      }
    }
    return providerSuccess(this.id, this.http.now(), [...fares.values()], 1, parsed.data.hasMore === false, remaining);
  }
}
