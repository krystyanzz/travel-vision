import { z } from "zod";
import { httpsUrlSchema, iataSchema, normalizedCashFareSchema, type NormalizedCashFare,
  type ProviderComplianceMeta, type ProviderFetchResult, type ProviderQuery } from "../../contracts";
import { BaseCashProvider, ProviderHttp, providerSuccess, type ProviderOptions } from "../base";

export type GoogleFlightsDriver = "searchapi" | "serpapi" | "flightpowers";
const cabinNumbers = { economy: 1, premium_economy: 2, business: 3, first: 4 } as const;
const airport = z.object({ id: iataSchema, date: z.string().optional(), time: z.string().optional() });
const segment = z.object({
  flight_number: z.string().min(1), airline: z.string().min(1), travel_class: z.string().optional(),
  departure_airport: airport, arrival_airport: airport, duration: z.number().positive().optional(),
});
const offer = z.object({ price: z.number().positive(), total_duration: z.number().int().positive(),
  flights: z.array(segment).min(1) });
const googleResponse = z.object({ best_flights: z.array(offer).optional(), other_flights: z.array(offer).optional(),
  error: z.string().optional(), search_metadata: z.object({ status: z.string().optional() }).optional() });
const powersResponse = z.array(z.object({
  from_airport: z.string(), to_airport: z.string(), departure_date: z.string(),
  price_as_number: z.number().positive(), duration_seconds: z.number().positive(),
  buy_link: httpsUrlSchema, airline: z.string(), stops: z.number().int().nonnegative(),
}));
const knownEmpty = /^(?:google flights (?:has not|hasn't) returned any results(?: for this query)?|no flights found|no results(?: found)?)[.!]?$/i;

export class GoogleFlightsProvider extends BaseCashProvider {
  readonly id: string;
  readonly compliance: ProviderComplianceMeta;
  private readonly http: ProviderHttp;

  constructor(private readonly driver: GoogleFlightsDriver, private readonly options: ProviderOptions & { baseUrl?: string }) {
    super();
    this.id = "google_flights_" + driver;
    const terms = { searchapi: "https://www.searchapi.io/terms", serpapi: "https://serpapi.com/terms",
      flightpowers: "https://flightpowers.com/integrations/api" };
    this.compliance = { accessMethod: "hosted_api", complianceStatus: "licensed_api",
      requiresUserCredentials: false, termsUrl: terms[driver] };
    this.http = new ProviderHttp(this, options);
  }

  /** `true` quando a chave da API hospedada está configurada (nunca expõe o valor). */
  get isConfigured(): boolean {
    return Boolean(this.options.apiKey?.trim());
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedCashFare>> {
    if (this.driver === "flightpowers") return this.fetchFlightPowers(query);
    const searchApi = this.driver === "searchapi";
    const url = new URL(searchApi ? "https://www.searchapi.io/api/v1/search" : "https://serpapi.com/search.json");
    url.search = new URLSearchParams({ engine: "google_flights", departure_id: query.origin, arrival_id: query.destination,
      outbound_date: query.departDate, currency: "BRL", hl: "pt", gl: "br",
      travel_class: searchApi ? (query.cabin === "first" ? "first_class" : query.cabin) : String(cabinNumbers[query.cabin]),
      ...(searchApi ? { flight_type: "one_way" } : { type: "2", api_key: this.options.apiKey ?? "" }),
    }).toString();
    const response = await this.http.get(url, searchApi ? { headers: { Authorization: "Bearer " + this.options.apiKey } } : {}, query.tier);
    if ("status" in response) return response;
    const parsed = googleResponse.safeParse(response.body);
    if (!parsed.success) return this.http.error("SCHEMA_MISMATCH", 1);
    const { best_flights, other_flights, error, search_metadata } = parsed.data;
    if (error && knownEmpty.test(error.trim())) return providerSuccess(this.id, this.http.now(), [], 1);
    if (error || (!best_flights && !other_flights) || search_metadata?.status?.toLowerCase() === "error") {
      return this.http.error("SCHEMA_MISMATCH", 1);
    }
    const fares = [...best_flights ?? [], ...other_flights ?? []].map(row => {
      const first = row.flights[0], last = row.flights[row.flights.length - 1];
      const flightNumbers = row.flights.map(flight => flight.flight_number.replace(/\s/g, ""));
      const main = row.flights.reduce((longest, leg) => (leg.duration ?? 0) > (longest.duration ?? 0) ? leg : longest);
      return {
        ...this.common(query), origin: first.departure_airport.id, destination: last.arrival_airport.id,
        sourceKey: JSON.stringify(row.flights.map(flight => [flight.flight_number, flight.departure_airport])),
        flightNumbers, operatingCarriers: [...new Set(row.flights.map(flight => flight.flight_number.match(/^[A-Z0-9]{2}(?=\s|\d)/)?.[0] ?? flight.airline))],
        price: { amount: row.price, currency: "BRL" }, durationMin: row.total_duration, stops: row.flights.length - 1,
        mixedCabinMainLegEconomy: main.travel_class?.toLowerCase() === "economy",
      };
    });
    return this.normalize(query, fares, true);
  }

  private common(query: ProviderQuery) {
    return { kind: "cash" as const, origin: query.origin, destination: query.destination, departDate: query.departDate,
      cabin: query.cabin, providerId: this.id, observedAt: this.http.now().toISOString(),
      availability: "unconfirmed" as const, isSynthetic: false };
  }

  private normalize(query: ProviderQuery, rows: unknown[], complete: boolean) {
    const parsed = z.array(normalizedCashFareSchema).safeParse(rows);
    if (!parsed.success || parsed.data.some(fare => fare.origin !== query.origin || fare.destination !== query.destination
      || fare.departDate !== query.departDate)) return this.http.error("SCHEMA_MISMATCH", 1);
    return providerSuccess(this.id, this.http.now(), parsed.data, 1, complete);
  }

  private async fetchFlightPowers(query: ProviderQuery) {
    let url: URL;
    try { url = new URL("/v1/flights/oneway", this.options.baseUrl || "https://api.flightpowers.com"); }
    catch { return this.http.error("NOT_CONFIGURED"); }
    const response = await this.http.get(url, { method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": this.options.apiKey ?? "" },
      body: JSON.stringify({ from_airport: query.origin, to_airport: query.destination, departure_date: query.departDate,
        seat_type: cabinNumbers[query.cabin], currency: "BRL", strict: true }),
    }, query.tier);
    if ("status" in response) return response;
    const state = response.headers.get("X-Search-Status");
    if (state === "degraded") return this.http.error("UPSTREAM_5XX", 1);
    const parsed = powersResponse.safeParse(response.body);
    if (!parsed.success || !parsed.data.length && state !== "empty" && state !== "partial") {
      return this.http.error("SCHEMA_MISMATCH", 1);
    }
    const code = (value: string) => value.match(/\(([A-Z]{3})\)$/)?.[1] ?? value;
    return this.normalize(query, parsed.data.map(row => ({
      ...this.common(query), origin: code(row.from_airport), destination: code(row.to_airport), departDate: row.departure_date,
      sourceKey: new URL(row.buy_link).searchParams.get("tfs") ?? row.buy_link,
      price: { amount: row.price_as_number, currency: "BRL" }, durationMin: Math.round(row.duration_seconds / 60),
      flightNumbers: [], operatingCarriers: [row.airline], stops: row.stops, deepLink: row.buy_link,
    })), state === "ok" || state === "empty");
  }
}
