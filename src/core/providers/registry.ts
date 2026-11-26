import { SeatsAeroProvider } from "./award/seatsAero";
import { GoogleFlightsProvider } from "./cash/googleFlights";
import { TravelpayoutsCashProvider } from "./cash/travelpayouts";
import { MockFlightProvider } from "./mock/mockFlightProvider";
import { assertCompliance, BaseAwardProvider, BaseCashProvider, providerFailure, type ProviderBudget } from "./base";
import type { ProviderComplianceMeta } from "../contracts";

export function providerMode(env: Record<string, string | undefined>): "mock" | "live" {
  if (env.PROVIDER_MODE === "live") return "live";
  if (!env.PROVIDER_MODE || env.PROVIDER_MODE === "mock") return "mock";
  throw new Error("Modo de provedores inválido.");
}

function limit(value: string | undefined, fallback: number) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

const notConfigured: ProviderComplianceMeta = { accessMethod: "hosted_api", complianceStatus: "licensed_api",
  requiresUserCredentials: false, termsUrl: "https://serpapi.com/terms" };

export function createProviders(env: Record<string, string | undefined> = process.env, budget?: ProviderBudget, now = () => new Date()) {
  const mock = new MockFlightProvider(env, now);
  if (providerMode(env) === "mock") {
    assertCompliance(mock.award);
    assertCompliance(mock.cash);
    return mock;
  }

  const award = env.AWARD_PROVIDER === "mock" ? new class extends BaseAwardProvider {
    readonly id = "award_unconfigured";
    readonly compliance = notConfigured;
    async fetchFares() { return providerFailure(this.id, now(), "NOT_CONFIGURED"); }
  }() : new SeatsAeroProvider({ apiKey: env.SEATS_AERO_API_KEY, budget, now,
    dailyLimit: limit(env.SEATS_AERO_DAILY_CALLS, 200), environment: env.NODE_ENV,
    productionApproved: env.SEATS_AERO_PRODUCTION_APPROVED === "true" });
  const driver =
    env.CASH_PROVIDER_DRIVER ||
    (env.TRAVELPAYOUTS_TOKEN
      ? "travelpayouts"
      : env.SEARCHAPI_API_KEY
        ? "searchapi"
        : "serpapi");
  const cash =
    driver === "travelpayouts"
      ? new TravelpayoutsCashProvider({
          apiKey: env.TRAVELPAYOUTS_TOKEN,
          marker: env.TRAVELPAYOUTS_MARKER,
          budget,
          now,
          dailyLimit: limit(env.TRAVELPAYOUTS_DAILY_CALLS, 500),
        })
      : driver === "searchapi" || driver === "serpapi" || driver === "flightpowers"
        ? new GoogleFlightsProvider(driver, {
            apiKey:
              driver === "searchapi"
                ? env.SEARCHAPI_API_KEY
                : driver === "serpapi"
                  ? env.SERPAPI_API_KEY
                  : env.FLIGHTPOWERS_API_KEY,
            baseUrl: env.FLIGHTPOWERS_BASE_URL,
            budget,
            now,
            dailyLimit: driver === "serpapi" ? limit(env.SERPAPI_DAILY_CALLS, 8) : 8,
          })
        : new (class extends BaseCashProvider {
            readonly id = "cash_unconfigured";
            readonly compliance = notConfigured;
            async fetchFares() {
              return providerFailure(this.id, now(), "NOT_CONFIGURED");
            }
          })();
  assertCompliance(award);
  assertCompliance(cash);
  return { award, cash };
}
