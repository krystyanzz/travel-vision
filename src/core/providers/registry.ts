import { SeatsAeroProvider } from "./award/seatsAero";
import { GoogleFlightsProvider } from "./cash/googleFlights";
import { TravelpayoutsCashProvider } from "./cash/travelpayouts";
import { MockFlightProvider } from "./mock/mockFlightProvider";
import { assertCompliance, BaseAwardProvider, BaseCashProvider, providerFailure, type ProviderBudget } from "./base";
import type { ProviderCapabilities, ProviderComplianceMeta } from "../contracts";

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

/**
 * Conjunto de provedores ativos. `premiumCash` é opcional: um Google Flights hospedado (SerpApi/SearchApi)
 * acionado sob demanda para Executiva/Premium/Primeira quando o feed principal é o Travelpayouts (só econômica).
 */
export interface ProviderSet {
  award: BaseAwardProvider;
  cash: BaseCashProvider;
  premiumCash?: GoogleFlightsProvider;
}

const has = (value: string | undefined) => Boolean(value?.trim());

function googleFlights(driver: "serpapi" | "searchapi" | "flightpowers", env: Record<string, string | undefined>,
  budget: ProviderBudget | undefined, now: () => Date) {
  return new GoogleFlightsProvider(driver, {
    apiKey: driver === "searchapi" ? env.SEARCHAPI_API_KEY : driver === "serpapi" ? env.SERPAPI_API_KEY : env.FLIGHTPOWERS_API_KEY,
    baseUrl: env.FLIGHTPOWERS_BASE_URL, budget, now,
    dailyLimit: driver === "serpapi" ? limit(env.SERPAPI_DAILY_CALLS, 8) : 8,
  });
}

export function createProviders(env: Record<string, string | undefined> = process.env, budget?: ProviderBudget,
  now = () => new Date()): ProviderSet {
  const mock = new MockFlightProvider(env, now);
  if (providerMode(env) === "mock") {
    assertCompliance(mock.award);
    assertCompliance(mock.cash);
    return mock;
  }

  // Seats.aero é ativada sempre que existir chave (mesmo com o legado AWARD_PROVIDER=mock em .env.local),
  // salvo desligamento explícito com AWARD_PROVIDER=disabled.
  const seatsEnabled = env.AWARD_PROVIDER !== "disabled" && has(env.SEATS_AERO_API_KEY);
  const award: BaseAwardProvider = seatsEnabled ? new SeatsAeroProvider({
    apiKey: env.SEATS_AERO_API_KEY?.trim(), budget, now,
    dailyLimit: limit(env.SEATS_AERO_DAILY_CALLS, 200), environment: env.NODE_ENV,
    productionApproved: env.SEATS_AERO_PRODUCTION_APPROVED === "true" }) : new class extends BaseAwardProvider {
    readonly id = "award_unconfigured";
    readonly compliance = notConfigured;
    async fetchFares() { return providerFailure(this.id, now(), "NOT_CONFIGURED"); }
  }();
  const driver =
    env.CASH_PROVIDER_DRIVER ||
    (env.TRAVELPAYOUTS_TOKEN
      ? "travelpayouts"
      : env.SEARCHAPI_API_KEY
        ? "searchapi"
        : "serpapi");
  const cash: BaseCashProvider =
    driver === "travelpayouts"
      ? new TravelpayoutsCashProvider({
          apiKey: env.TRAVELPAYOUTS_TOKEN,
          marker: env.TRAVELPAYOUTS_MARKER,
          budget,
          now,
          dailyLimit: limit(env.TRAVELPAYOUTS_DAILY_CALLS, 500),
        })
      : driver === "searchapi" || driver === "serpapi" || driver === "flightpowers"
        ? googleFlights(driver, env, budget, now)
        : new (class extends BaseCashProvider {
            readonly id = "cash_unconfigured";
            readonly compliance = notConfigured;
            async fetchFares() {
              return providerFailure(this.id, now(), "NOT_CONFIGURED");
            }
          })();
  // Híbrido: Travelpayouts cobre a econômica em massa (sem custo de cota) e o Google Flights hospedado
  // entra sob demanda para cabines premium sempre que houver chave SerpApi/SearchApi.
  const premiumCash = cash instanceof TravelpayoutsCashProvider
    ? has(env.SERPAPI_API_KEY) ? googleFlights("serpapi", env, budget, now)
      : has(env.SEARCHAPI_API_KEY) ? googleFlights("searchapi", env, budget, now) : undefined
    : undefined;
  assertCompliance(award);
  assertCompliance(cash);
  if (premiumCash) assertCompliance(premiumCash);
  return premiumCash ? { award, cash, premiumCash } : { award, cash };
}

const cashIsLive = (cash: BaseCashProvider) =>
  cash instanceof TravelpayoutsCashProvider ? cash.isConfigured
    : cash instanceof GoogleFlightsProvider ? cash.isConfigured : false;

/** Metadados seguros (sem chaves, URLs ou segredos) sobre as fontes ativas, para a UI decidir o que exibir. */
export function describeProviderCapabilities(providers: ProviderSet, mode: "mock" | "live"): ProviderCapabilities {
  if (mode === "mock") {
    return { mode, awardLive: false, premiumCashLive: false, economyCashLive: false,
      activeAwardProvider: null, activeCashProviders: [] };
  }
  const awardLive = providers.award instanceof SeatsAeroProvider && providers.award.isUsable;
  const primaryLive = cashIsLive(providers.cash);
  const premiumLive = Boolean(providers.premiumCash?.isConfigured);
  const primaryCoversPremium = primaryLive && providers.cash instanceof GoogleFlightsProvider;
  return {
    mode,
    awardLive,
    premiumCashLive: premiumLive || primaryCoversPremium,
    economyCashLive: primaryLive,
    activeAwardProvider: awardLive ? providers.award.id : null,
    activeCashProviders: [
      ...(primaryLive ? [providers.cash.id] : []),
      ...(premiumLive && providers.premiumCash ? [providers.premiumCash.id] : []),
    ],
  };
}
