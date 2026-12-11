import { z } from "zod";
import {
  httpsUrlSchema,
  iataSchema,
  normalizedCashFareSchema,
  type NormalizedCashFare,
  type ProviderComplianceMeta,
  type ProviderFetchResult,
  type ProviderQuery,
} from "../../contracts";
import { travelpayoutsMarkerValue } from "../../search/affiliateLinks";
import { BaseCashProvider, ProviderHttp, providerSuccess, type ProviderOptions } from "../base";

const tpRowSchema = z.object({
  origin: iataSchema.optional(),
  destination: iataSchema.optional(),
  origin_airport: iataSchema.optional(),
  destination_airport: iataSchema.optional(),
  price: z.number().positive(),
  airline: z.string().min(1).optional(),
  flight_number: z.union([z.string(), z.number()]).optional(),
  departure_at: z.string().min(10),
  transfers: z.number().int().nonnegative().optional(),
  duration: z.number().int().positive().optional(),
  duration_to: z.number().int().positive().optional(),
  link: z.string().min(1).optional(),
});

const tpResponseSchema = z.object({
  success: z.boolean(),
  data: z.array(tpRowSchema).optional(),
  error: z.string().optional(),
  currency: z.string().optional(),
});

export interface TravelpayoutsProviderOptions extends ProviderOptions {
  marker?: string;
  /** SubID opcional (`TRAVELPAYOUTS_SUB_ID`), sanitizado `[a-zA-Z0-9_-]{1,32}` e anexado como `marker=ID.SubID`. */
  subId?: string;
}

/**
 * Adapter oficial Travelpayouts / Aviasales Data API v3 (`prices_for_dates`).
 * Gratuito via programa de afiliados (60–600 req/min em tarifas reais cacheadas, classe econômica).
 * Usa X-Access-Token no header para nunca expor credenciais na URL.
 */
export class TravelpayoutsCashProvider extends BaseCashProvider {
  readonly id = "travelpayouts";
  readonly compliance: ProviderComplianceMeta = {
    accessMethod: "partner_api",
    complianceStatus: "licensed_api",
    requiresUserCredentials: false,
    termsUrl: "https://support.travelpayouts.com/hc/en-us/articles/203956163-Aviasales-Data-API",
  };
  private readonly http: ProviderHttp;
  private readonly apiKey?: string;
  private readonly marker?: string;

  constructor(options: TravelpayoutsProviderOptions = {}) {
    super();
    this.apiKey = options.apiKey?.trim() || undefined;
    this.marker = travelpayoutsMarkerValue(options.marker, options.subId);
    this.http = new ProviderHttp(this, {
      dailyLimit: 1000,
      requestsPerMinute: 60,
      ...options,
      apiKey: this.apiKey,
    });
  }

  /** `true` quando o token do programa de afiliados está configurado (nunca expõe o valor). */
  get isConfigured(): boolean {
    return Boolean(this.apiKey);
  }

  async fetchFares(query: ProviderQuery): Promise<ProviderFetchResult<NormalizedCashFare>> {
    // O endpoint v3/prices_for_dates da Aviasales retorna apenas tarifas de classe econômica.
    // Evita desperdício de cota e nunca rotula econômica como executiva/primeira.
    if (query.cabin !== "economy") {
      return providerSuccess(this.id, this.http.now(), [], 0, true);
    }

    const url = new URL("https://api.travelpayouts.com/aviasales/v3/prices_for_dates");
    url.search = new URLSearchParams({
      origin: query.origin,
      destination: query.destination,
      departure_at: query.departDate,
      one_way: "true",
      sorting: "price",
      unique: "false",
      limit: "30",
      currency: "brl",
    }).toString();

    const response = await this.http.get(
      url,
      {
        headers: {
          "X-Access-Token": this.apiKey ?? "",
          Accept: "application/json",
        },
      },
      query.tier,
    );
    return this.handleResponse(query, response, true, 30);
  }

  /**
   * Busca todas as datas reais em cache para um par origem/destino num mês (`YYYY-MM`)
   * em uma única chamada HTTP (padrão oficial do endpoint Aviasales `prices_for_dates`).
   */
  async fetchMonthFares(
    origin: string,
    destination: string,
    month: string,
    tier = 2,
  ): Promise<ProviderFetchResult<NormalizedCashFare>> {
    const url = new URL("https://api.travelpayouts.com/aviasales/v3/prices_for_dates");
    url.search = new URLSearchParams({
      origin,
      destination,
      departure_at: month,
      one_way: "true",
      sorting: "price",
      unique: "false",
      limit: "30",
      currency: "brl",
    }).toString();

    const response = await this.http.get(
      url,
      {
        headers: {
          "X-Access-Token": this.apiKey ?? "",
          Accept: "application/json",
        },
      },
      tier,
    );
    return this.handleResponse(
      { origin, destination, departDate: `${month}-01`, cabin: "economy", tier },
      response,
      false,
      30,
    );
  }

  /**
   * Busca sob demanda as melhores tarifas reais em cache a partir de uma origem
   * (para qualquer destino quando `destination` é omitido, ou para um par específico).
   */
  async fetchExploreFares(
    origin: string,
    destination?: string,
    limit = 25,
    tier = 2,
  ): Promise<ProviderFetchResult<NormalizedCashFare>> {
    const effectiveLimit = Math.min(Math.max(limit, 1), 30);
    const params = new URLSearchParams({
      origin,
      one_way: "true",
      sorting: "price",
      unique: "false",
      limit: String(effectiveLimit),
      currency: "brl",
    });
    if (destination) params.set("destination", destination);

    const url = new URL("https://api.travelpayouts.com/aviasales/v3/prices_for_dates");
    url.search = params.toString();

    const response = await this.http.get(
      url,
      {
        headers: {
          "X-Access-Token": this.apiKey ?? "",
          Accept: "application/json",
        },
      },
      tier,
    );
    return this.handleResponse(
      { origin, destination: destination ?? "*", departDate: "", cabin: "economy", tier },
      response,
      false,
      effectiveLimit,
    );
  }

  private handleResponse(
    query: ProviderQuery,
    response: Awaited<ReturnType<ProviderHttp["get"]>>,
    exactDateOnly: boolean,
    requestedLimit: number,
  ): ProviderFetchResult<NormalizedCashFare> {
    if ("status" in response) return response;

    const parsed = tpResponseSchema.safeParse(response.body);
    if (!parsed.success || !parsed.data.success) {
      return this.http.error("SCHEMA_MISMATCH", 1);
    }

    const rows = parsed.data.data ?? [];
    const observedAt = this.http.now().toISOString();
    const fares: NormalizedCashFare[] = [];

    for (const row of rows) {
      const origin = (row.origin_airport ?? row.origin ?? "").toUpperCase();
      const destination = (row.destination_airport ?? row.destination ?? "").toUpperCase();
      const cityOrigin = (row.origin ?? "").toUpperCase();
      const cityDest = (row.destination ?? "").toUpperCase();
      const departDate = row.departure_at.slice(0, 10);

      const originMatches = origin === query.origin || cityOrigin === query.origin;
      const destMatches =
        query.destination === "*" || destination === query.destination || cityDest === query.destination;
      const dateMatches =
        !query.departDate
          ? true
          : exactDateOnly
            ? departDate === query.departDate
            : departDate.startsWith(query.departDate.slice(0, 7));

      if (!originMatches || !destMatches || !dateMatches || !origin || !destination) {
        continue;
      }

      const carrier = row.airline?.trim().toUpperCase();
      const flightNum =
        carrier && row.flight_number != null && String(row.flight_number).trim()
          ? `${carrier}${String(row.flight_number).trim()}`
          : null;
      const durationMin = row.duration_to ?? row.duration;
      const rawLink = row.link?.startsWith("/")
        ? `https://www.aviasales.com${row.link}${
            this.marker ? `${row.link.includes("?") ? "&" : "?"}marker=${encodeURIComponent(this.marker)}` : ""
          }`
        : undefined;
      const deepLink = rawLink && httpsUrlSchema.safeParse(rawLink).success ? rawLink : undefined;

      const candidate = normalizedCashFareSchema.safeParse({
        kind: "cash",
        providerId: this.id,
        // Identidade estável da oferta (sem o preço): a mesma partida em preços diferentes vira um único fingerprint
        // e a deduplicação mantém a menor tarifa em vez de gravar snapshots duplicados.
        sourceKey: [
          origin,
          destination,
          row.departure_at,
          carrier ?? "XX",
          flightNum ?? "",
          row.transfers ?? "u",
        ].join("|"),
        origin,
        destination,
        departDate,
        cabin: "economy",
        price: { amount: row.price, currency: "BRL" },
        flightNumbers: flightNum ? [flightNum] : [],
        operatingCarriers: carrier ? [carrier] : [],
        stops: row.transfers,
        durationMin,
        deepLink,
        availability: "unconfirmed",
        isSynthetic: false,
        observedAt,
      });

      if (!candidate.success) return this.http.error("SCHEMA_MISMATCH", 1);
      fares.push(candidate.data);
    }

    const complete = rows.length < requestedLimit;
    return providerSuccess(this.id, this.http.now(), fares, 1, complete);
  }
}
