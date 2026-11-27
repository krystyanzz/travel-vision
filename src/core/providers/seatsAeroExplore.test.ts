import { describe, expect, it, vi } from "vitest";
import { SeatsAeroProvider } from "./award/seatsAero";

const now = () => new Date("2027-01-10T12:00:00Z");

function row(overrides: Record<string, unknown> = {}) {
  return {
    ID: "avail-1", Route: { OriginAirport: "GRU", DestinationAirport: "MAD" }, Date: "2027-02-14", Source: "american",
    UpdatedAt: "2027-01-10T11:00:00Z", TaxesCurrency: "USD",
    YAvailable: true, YMileageCost: "35000", YTotalTaxes: 5610, YRemainingSeats: 4, YDirect: true, YAirlines: "IB",
    WAvailable: false, WMileageCost: "0", WTotalTaxes: 0, WRemainingSeats: 0, WDirect: false, WAirlines: "",
    JAvailable: true, JMileageCost: 57500, JTotalTaxes: 9840, JRemainingSeats: 2, JDirect: true, JAirlines: "IB, AA",
    FAvailable: true, FMileageCost: "85000", FTotalTaxes: 9840, FRemainingSeats: 0, FDirect: false, FAirlines: "AA",
    ...overrides,
  };
}

function provider(fetcher: typeof fetch, extra: Partial<ConstructorParameters<typeof SeatsAeroProvider>[0]> = {}) {
  return new SeatsAeroProvider({ apiKey: "partner-key", fetcher, now, environment: "development", ...extra });
}

describe("SeatsAeroProvider.fetchExploreAwards", () => {
  it("maps every available cabin with miles, cents taxes, seats, carriers and canonical programs", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ hasMore: false, data: [row()] }));
    const result = await provider(fetcher).fetchExploreAwards({ origin: "GRU", destination: "MAD",
      departFrom: "2027-02-01", departTo: "2027-02-28" });
    expect(result.status).toBe("OK");
    if (result.status !== "OK") return;
    expect(result.fares.map(fare => fare.cabin).sort()).toEqual(["business", "economy", "first"]);
    expect(result.fares.find(fare => fare.cabin === "business")).toMatchObject({
      kind: "award", providerId: "seats_aero", program: "aadvantage", miles: 57500,
      taxes: { amount: 98.4, currency: "USD" }, seatsAvailable: 2, stops: 0, operatingCarriers: ["IB", "AA"],
      departDate: "2027-02-14", availability: "cached", isSynthetic: false, observedAt: "2027-01-10T11:00:00Z",
    });
    // 0 assentos na Seats.aero significa "desconhecido": nunca vira 0 assentos confirmados.
    expect(result.fares.find(fare => fare.cabin === "first")?.seatsAvailable).toBeUndefined();
    expect(new Set(result.fares.map(fare => fare.sourceKey)).size).toBe(3);
    const [url, init] = fetcher.mock.calls[0];
    const params = new URL(String(url)).searchParams;
    expect(String(url)).toMatch(/^https:\/\/seats\.aero\/partnerapi\/search\?/);
    expect(params.get("origin_airport")).toBe("GRU");
    expect(params.get("destination_airport")).toBe("MAD");
    expect(params.get("start_date")).toBe("2027-02-01");
    expect(params.get("end_date")).toBe("2027-02-28");
    expect(params.has("cabins")).toBe(false);
    expect(init?.headers).toMatchObject({ "Partner-Authorization": "partner-key" });
  });

  it("filters a single cabin and maps premium economy to the Seats.aero cabin name", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ hasMore: false, data: [row({ Source: "azul" })] }));
    const result = await provider(fetcher).fetchExploreAwards({ origin: "GRU", destination: "MAD", cabin: "business" });
    expect(result).toMatchObject({ status: "OK", fares: [{ cabin: "business", program: "azul_fidelidade" }] });
    await provider(fetcher).fetchExploreAwards({ origin: "GRU", destination: "MAD", cabin: "premium_economy" });
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("cabins")).toBe("business");
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get("cabins")).toBe("premium");
  });

  it("searches a default radar of destinations when no destination is informed", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ hasMore: false, data: [] }));
    await provider(fetcher).fetchExploreAwards({ origin: "GRU" });
    const destinations = new URL(String(fetcher.mock.calls[0][0])).searchParams.get("destination_airport")?.split(",") ?? [];
    expect(destinations).toEqual(expect.arrayContaining(["LIS", "MAD", "MIA"]));
    expect(destinations).not.toContain("GRU");
  });

  it("returns NO_RESULTS (complete only when the provider confirms) for an empty availability list", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ hasMore: false, data: [] }))
      .mockResolvedValueOnce(Response.json({ hasMore: false, data: [row({ JAvailable: false, YAvailable: false, FAvailable: false })] }));
    const seats = provider(fetcher);
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD" }))
      .toMatchObject({ status: "NO_RESULTS", complete: true, apiCallsUsed: 1 });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD" }))
      .toMatchObject({ status: "NO_RESULTS", complete: true });
  });

  it("classifies HTTP failures, invalid payloads and out-of-scope rows as PROVIDER_ERROR", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ unexpected: true }))
      .mockResolvedValueOnce(Response.json({ hasMore: false, data: [row({ Route: { OriginAirport: "GIG", DestinationAirport: "MAD" } })] }))
      .mockResolvedValueOnce(Response.json({ hasMore: false, data: [row({ Date: "2027-05-01" })] }));
    const seats = provider(fetcher);
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "AUTH_FAILED", retryable: false });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "SCHEMA_MISMATCH" });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "SCHEMA_MISMATCH" });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", departFrom: "2027-02-01", departTo: "2027-02-28" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "SCHEMA_MISMATCH" });
  });

  it("enforces the daily budget without issuing the HTTP call", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ hasMore: false, data: [] }));
    const seats = provider(fetcher, { dailyLimit: 1 });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", tier: 0 })).toMatchObject({ status: "NO_RESULTS" });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", tier: 0 }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "QUOTA_EXCEEDED", apiCallsUsed: 0, retryable: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("treats only explicit hasMore=false as complete across false, true and omitted variants", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ hasMore: false, data: [row()] }))
      .mockResolvedValueOnce(Response.json({ hasMore: true, data: [row()] }))
      .mockResolvedValueOnce(Response.json({ data: [row()] }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    const seats = provider(fetcher);
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", cabin: "business" }))
      .toMatchObject({ status: "OK", partial: false });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", cabin: "business" }))
      .toMatchObject({ status: "OK", partial: true });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", cabin: "business" }))
      .toMatchObject({ status: "OK", partial: true });
    expect(await seats.fetchExploreAwards({ origin: "GRU", destination: "MAD", cabin: "business" }))
      .toMatchObject({ status: "NO_RESULTS", complete: false });
  });

  it("refuses to call the partner API without a key or in production without written approval", async () => {
    const fetcher = vi.fn<typeof fetch>();
    expect(await new SeatsAeroProvider({ fetcher, now }).fetchExploreAwards({ origin: "GRU" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "NOT_CONFIGURED" });
    expect(await provider(fetcher, { environment: "production", productionApproved: false }).fetchExploreAwards({ origin: "GRU" }))
      .toMatchObject({ status: "PROVIDER_ERROR", errorCode: "POLICY_BLOCKED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
