import { expect, it, vi } from "vitest";
import { SeatsAeroProvider } from "./award/seatsAero";
import { GoogleFlightsProvider } from "./cash/googleFlights";
import { TravelpayoutsCashProvider } from "./cash/travelpayouts";
import { MockFlightProvider } from "./mock/mockFlightProvider";
import { createProviders } from "./registry";
const query = { origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" } as const;

it("normalizes Seats.aero cents and seats", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ hasMore: false, data: [{
    ID: "abc", Route: { OriginAirport: "GRU", DestinationAirport: "LIS" }, Date: query.departDate,
    Source: "aeroplan", JAvailable: true, JMileageCost: 60000, JTotalTaxes: 6816,
    TaxesCurrency: "EUR", JRemainingSeats: 2, JDirect: true, JAirlines: "TP"
  }] }));
  expect(await new SeatsAeroProvider({ apiKey: "test", fetcher }).fetchFares(query)).toMatchObject({
    status: "OK", fares: [{ miles: 60000, taxes: { amount: 68.16, currency: "EUR" }, seatsAvailable: 2 }],
  });
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({ "Partner-Authorization": "test" });
});

it.each([true, false])("distinguishes empty response completeness %s", async (complete) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [], hasMore: !complete }));
  expect(await new SeatsAeroProvider({ apiKey: "test", fetcher }).fetchFares(query))
    .toMatchObject({ status: "NO_RESULTS", complete });
});

it.each([[401, "AUTH_FAILED", false], [403, "AUTH_FAILED", false], [400, "SCHEMA_MISMATCH", false],
  [404, "SCHEMA_MISMATCH", false], [422, "SCHEMA_MISMATCH", false], [429, "RATE_LIMITED", true],
  [500, "UPSTREAM_5XX", true]] as const)(
  "classifies upstream HTTP %s", async (status, errorCode, retryable) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status, headers: { "Retry-After": "120" } }));
    expect(await new SeatsAeroProvider({ apiKey: "test", fetcher }).fetchFares(query)).toMatchObject({
      status: "PROVIDER_ERROR", errorCode, retryable, ...(status === 429 ? { retryAfterSec: 120 } : {}),
    });
  },
);

it("classifies timeouts and invalid schemas separately", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new DOMException("aborted", "TimeoutError"))
    .mockResolvedValueOnce(Response.json({ invalid: true }));
  const provider = new SeatsAeroProvider({ apiKey: "test", fetcher });
  expect(await provider.fetchFares(query)).toMatchObject({ errorCode: "TIMEOUT" });
  expect(await provider.fetchFares(query)).toMatchObject({ errorCode: "SCHEMA_MISMATCH" });
});

it.each(["searchapi", "serpapi"] as const)("normalizes %s one-way tickets", async (driver) => {
  const provider = new GoogleFlightsProvider(driver, { apiKey: "test", fetcher: async () => Response.json({
    best_flights: [{ price: 2990, total_duration: 575, flights: [{
      flight_number: "TP 88", airline: "TAP", travel_class: "Business",
      departure_airport: { id: "GRU" }, arrival_airport: { id: "LIS" },
    }] }],
  }) });
  expect(await provider.fetchFares(query)).toMatchObject({
    status: "OK", fares: [{ price: { amount: 2990, currency: "BRL" }, stops: 0, flightNumbers: ["TP88"] }],
  });
});

it("blocks synthetic fares in production and defaults to mock in development", async () => {
  expect(await new MockFlightProvider({ NODE_ENV: "production" }).award.fetchFares(query))
    .toMatchObject({ errorCode: "POLICY_BLOCKED" });
  const { award } = createProviders({ AWARD_PROVIDER: "seats_aero" });
  expect(await award.fetchFares(query)).toMatchObject({
    status: "OK", fares: expect.arrayContaining([expect.objectContaining({ availability: "mock", isSynthetic: true })]),
  });
});

it("distinguishes FlightPowers degraded, partial, empty and successful responses", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json([], { headers: { "X-Search-Status": "degraded" } }))
    .mockResolvedValueOnce(Response.json([], { headers: { "X-Search-Status": "partial" } }))
    .mockResolvedValueOnce(Response.json([], { headers: { "X-Search-Status": "empty" } }))
    .mockResolvedValueOnce(Response.json([{
      from_airport: "São Paulo (GRU)", to_airport: "Lisboa (LIS)", departure_date: query.departDate,
      price_as_number: 2990, duration_seconds: 34500, buy_link: "https://www.google.com/travel/flights?tfs=example",
      airline: "TAP", stops: 0,
    }], { headers: { "X-Search-Status": "ok" } }));
  const provider = new GoogleFlightsProvider("flightpowers", { apiKey: "test", fetcher });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "UPSTREAM_5XX" });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "NO_RESULTS", complete: false });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "NO_RESULTS", complete: true });
  expect(await provider.fetchFares(query)).toMatchObject({
    status: "OK", fares: [{ origin: "GRU", destination: "LIS", durationMin: 575, price: { amount: 2990, currency: "BRL" } }],
  });
});

it("honors Retry-After across routes after a provider throttles a request", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "120" } }))
    .mockResolvedValueOnce(Response.json({ data: [], hasMore: false }));
  let time = Date.parse("2027-01-01T00:00:00Z");
  const provider = new SeatsAeroProvider({ apiKey: "test", fetcher, now: () => new Date(time) });
  expect(await provider.fetchFares(query)).toMatchObject({ errorCode: "RATE_LIMITED", retryAfterSec: 120 });
  time += 60_000;
  expect(await provider.fetchFares({ ...query, origin: "GIG" })).toMatchObject({
    errorCode: "RATE_LIMITED", apiCallsUsed: 0, retryAfterSec: 60,
  });
  time += 60_000;
  expect(await provider.fetchFares(query)).toMatchObject({ status: "NO_RESULTS", complete: true });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("stops Seats.aero calls when the upstream daily balance reaches zero", async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [], hasMore: false }, {
    headers: { "X-RateLimit-Remaining": "0" },
  }));
  const now = () => new Date("2027-01-01T23:00:00Z");
  const provider = new SeatsAeroProvider({ apiKey: "test", fetcher, now });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "NO_RESULTS", rateLimitRemaining: 0 });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "PROVIDER_ERROR", retryAfterSec: 3600, apiCallsUsed: 0 });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("blocks the Seats.aero personal API key in production until written approval is configured", async () => {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetcher);
  try {
    const { award } = createProviders({
      NODE_ENV: "production", PROVIDER_MODE: "live", AWARD_PROVIDER: "seats_aero", SEATS_AERO_API_KEY: "test",
    });
    expect(await award.fetchFares(query)).toMatchObject({ errorCode: "POLICY_BLOCKED", apiCallsUsed: 0 });
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("accepts the known SerpApi empty message and rejects other upstream errors", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: "Google Flights has not returned any results for this query." }))
    .mockResolvedValueOnce(Response.json({ error: "Unexpected provider response." }));
  const provider = new GoogleFlightsProvider("serpapi", { apiKey: "test", fetcher });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "NO_RESULTS", complete: true });
  expect(await provider.fetchFares(query)).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "SCHEMA_MISMATCH" });
});

it("normalizes Travelpayouts economy fares, appends affiliate marker and sends X-Access-Token header", async () => {
  const economyQuery = { ...query, cabin: "economy" as const };
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    success: true,
    currency: "brl",
    data: [
      {
        origin_airport: "GRU",
        destination_airport: "LIS",
        price: 3420,
        airline: "tp",
        flight_number: 88,
        departure_at: "2027-03-10T22:15:00-03:00",
        transfers: 0,
        duration_to: 585,
        link: "/search/GRU1003LIS1",
      },
      {
        // Outro dia retornado no cache: deve ser ignorado sem falhar
        origin_airport: "GRU",
        destination_airport: "LIS",
        price: 3100,
        airline: "tp",
        departure_at: "2027-03-11T22:15:00-03:00",
        transfers: 0,
      },
    ],
  }));
  const provider = new TravelpayoutsCashProvider({ apiKey: "tp_token_123", marker: "424242", fetcher });
  const result = await provider.fetchFares(economyQuery);
  expect(result).toMatchObject({
    status: "OK",
    providerId: "travelpayouts",
    apiCallsUsed: 1,
    fares: [
      {
        origin: "GRU",
        destination: "LIS",
        departDate: "2027-03-10",
        cabin: "economy",
        price: { amount: 3420, currency: "BRL" },
        flightNumbers: ["TP88"],
        operatingCarriers: ["TP"],
        stops: 0,
        durationMin: 585,
        deepLink: "https://www.aviasales.com/search/GRU1003LIS1?marker=424242",
        availability: "unconfirmed",
        isSynthetic: false,
      },
    ],
  });
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({ "X-Access-Token": "tp_token_123" });
});

it("returns zero-call NO_RESULTS for non-economy Travelpayouts queries and handles empty/error payloads", async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ success: true, data: [] }))
    .mockResolvedValueOnce(Response.json({ success: false, error: "Invalid token" }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "90" } }));
  const provider = new TravelpayoutsCashProvider({ apiKey: "tp_token_123", fetcher });

  // Executiva não consome cota
  expect(await provider.fetchFares(query)).toMatchObject({ status: "NO_RESULTS", apiCallsUsed: 0, complete: true });
  expect(fetcher).not.toHaveBeenCalled();

  // Econômica sem resultados => NO_RESULTS (não PROVIDER_ERROR)
  const eco = { ...query, cabin: "economy" as const };
  expect(await provider.fetchFares(eco)).toMatchObject({ status: "NO_RESULTS", apiCallsUsed: 1, complete: true });
  expect(await provider.fetchFares(eco)).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "SCHEMA_MISMATCH" });
  expect(await provider.fetchFares(eco)).toMatchObject({ status: "PROVIDER_ERROR", errorCode: "RATE_LIMITED", retryAfterSec: 90 });
});

it("wires TravelpayoutsCashProvider in live registry explicitly and via TRAVELPAYOUTS_TOKEN auto-detection", () => {
  const explicit = createProviders({
    PROVIDER_MODE: "live",
    AWARD_PROVIDER: "mock",
    CASH_PROVIDER_DRIVER: "travelpayouts",
    TRAVELPAYOUTS_TOKEN: "tp_live",
  });
  expect(explicit.cash.id).toBe("travelpayouts");
  expect(explicit.award.id).toBe("award_unconfigured");

  const inferred = createProviders({
    PROVIDER_MODE: "live",
    AWARD_PROVIDER: "mock",
    TRAVELPAYOUTS_TOKEN: "tp_live",
  });
  expect(inferred.cash.id).toBe("travelpayouts");
});
