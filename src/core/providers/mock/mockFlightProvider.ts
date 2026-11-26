import { createHash } from "node:crypto";
import type { Cabin, FxRates, NormalizedAwardFare, NormalizedCashFare, ProviderComplianceMeta, ProviderQuery } from "../../contracts";
import { BaseAwardProvider, BaseCashProvider, providerFailure, providerSuccess } from "../base";
import { benchmarkForProgram } from "../../cpm/benchmarks";

export const MOCK_ROUTES = [
  ["VIX", "GRU", "domestic_br"], ["GRU", "LIS", "europe"], ["GRU", "MIA", "north_america"],
  ["GIG", "LIS", "europe"], ["GIG", "MIA", "north_america"], ["GRU", "MAD", "europe"],
  ["VIX", "LIS", "europe"], ["GIG", "GRU", "domestic_br"],
] as const;
const programs = ["smiles", "latam_pass", "azul_fidelidade", "aeroplan", "avios"];
const seed = (value: string) => createHash("sha256").update(value).digest().readUInt32BE();
const metadata: ProviderComplianceMeta = { accessMethod: "mock", complianceStatus: "mock_only",
  requiresUserCredentials: false, termsUrl: "https://opensource.org/license/mit" };
export const MOCK_CABINS: Cabin[] = ["economy", "premium_economy", "business", "first"];
const rates = { USD: 5.42, EUR: 6.05 };

export function mocksAllowed(env: Record<string, string | undefined>): boolean {
  return env.NODE_ENV !== "production" || env.ALLOW_MOCK_PROVIDERS === "true";
}

export function mockFx(now: Date): FxRates {
  return Object.fromEntries(Object.entries(rates).map(([currency, sell]) => [currency, {
    sell, quotedAt: now.toISOString(), sourceId: "bcb-ptax", isSynthetic: true,
  }]));
}

export class MockFlightProvider {
  readonly award: BaseAwardProvider;
  readonly cash: BaseCashProvider;

  constructor(env: Record<string, string | undefined> = process.env, now: () => Date = () => new Date()) {
    const result = <T>(providerId: string, query: ProviderQuery, generate: () => T[]) => {
      if (!mocksAllowed(env)) return providerFailure(providerId, now(), "POLICY_BLOCKED");
      return providerSuccess(providerId, now(),
        query.origin === "ZZZ" || query.destination === "ZZZ" ? [] : generate(), 0);
    };

    this.cash = new class extends BaseCashProvider {
      readonly id = "mock_cash";
      readonly compliance = metadata;
      async fetchFares(query: ProviderQuery) {
        return result(this.id, query, () => {
          const fixture = makeFixture(query, now());
          const fare: NormalizedCashFare = { ...fixture.common, kind: "cash", providerId: this.id,
            sourceKey: "cash", price: { amount: fixture.price, currency: "BRL" } };
          return [fare];
        });
      }
    }();

    this.award = new class extends BaseAwardProvider {
      readonly id = "mock_award";
      readonly compliance = metadata;
      async fetchFares(query: ProviderQuery) {
        return result(this.id, query, () => {
          const { common, price } = makeFixture(query, now());
          return programs.map((program, index): NormalizedAwardFare => {
            const hash = seed([query.origin, query.destination, query.departDate, query.cabin, program].join("|"));
            const variation = [2.9, 1, 0.64, 1.4, 2.4][(hash + index) % 5];
            const currency = (["BRL", "USD", "EUR"] as const)[index % 3];
            const highTaxes = hash % 11 === 0;
            const taxesBrl = Math.round(price * (highTaxes ? 0.57 : 0.025 + (hash % 6) / 100));
            const miles = Math.max(3000, Math.round((price - taxesBrl) / benchmarkForProgram(program) / variation) * 1000);
            return { ...common, kind: "award", providerId: this.id, sourceKey: program, program, miles,
              taxes: { amount: Math.round(taxesBrl / (currency === "BRL" ? 1 : rates[currency]) * 100) / 100, currency },
              seatsAvailable: 1 + hash % 5 };
          });
        });
      }
    }();
  }
}

function makeFixture(query: ProviderQuery, now: Date) {
  const { origin, destination, departDate, cabin } = query;
  const hash = seed([origin, destination, departDate, cabin].join("|"));
  const domestic = ["GRU", "GIG", "VIX"].includes(destination);
  const base = domestic ? 360 : destination === "MIA" ? 1750 : 2450;
  const price = Math.round(base * [1, 1.5, 3.3, 5][MOCK_CABINS.indexOf(cabin)] * (0.7 + (hash % 90) / 100));
  const stops = origin === "VIX" && !domestic ? 1 : hash % 4 === 0 ? 1 : 0;
  const durationMin = (domestic ? 75 : destination === "MIA" ? 520 : 575) + stops * 105 + hash % 40;
  const carrier = domestic ? ["G3", "LA", "AD"][hash % 3] : destination === "MIA" ? "AA" : "TP";
  const departAt = new Date(departDate + "T21:00:00Z");
  return { price, common: { origin, destination, departDate, cabin, stops, durationMin,
    departAt: departAt.toISOString(), arriveAt: new Date(departAt.getTime() + durationMin * 60_000).toISOString(),
    operatingCarriers: [carrier], flightNumbers: [carrier + (100 + hash % 899)],
    isSynthetic: true, availability: "mock" as const, observedAt: now.toISOString() } };
}
