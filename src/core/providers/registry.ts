import { AwardClawProvider } from "./award/awardClaw";
import { CompositeAwardProvider, type CompositeAwardMember } from "./award/composite";
import { EconoMilhaProvider } from "./award/economilha";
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

  // Multi-provedor híbrido de milhas: combina EconoMilha (BR), Seats.aero (amplo) e AwardClaw (Executiva/Primeira)
  // sempre que suas respectivas chaves estiverem configuradas, salvo desligamento explícito (AWARD_PROVIDER=disabled).
  const awardMembers: CompositeAwardMember[] = [];
  if (env.AWARD_PROVIDER !== "disabled") {
    if (has(env.ECONOMILHA_API_KEY) && has(env.ECONOMILHA_BASE_URL)) {
      awardMembers.push(new EconoMilhaProvider({
        apiKey: env.ECONOMILHA_API_KEY?.trim(),
        baseUrl: env.ECONOMILHA_BASE_URL?.trim(),
        budget,
        now,
        dailyLimit: limit(env.ECONOMILHA_DAILY_CALLS, 200),
      }));
    }
    if (has(env.SEATS_AERO_API_KEY)) {
      awardMembers.push(new SeatsAeroProvider({
        apiKey: env.SEATS_AERO_API_KEY?.trim(),
        budget,
        now,
        dailyLimit: limit(env.SEATS_AERO_DAILY_CALLS, 200),
        environment: env.NODE_ENV,
        productionApproved: env.SEATS_AERO_PRODUCTION_APPROVED === "true",
      }));
    }
    if (has(env.AWARDCLAW_API_KEY)) {
      awardMembers.push(new AwardClawProvider({
        apiKey: env.AWARDCLAW_API_KEY?.trim(),
        budget,
        now,
        dailyLimit: limit(env.AWARDCLAW_DAILY_CALLS, 200),
        environment: env.NODE_ENV,
        productionApproved: env.AWARDCLAW_PRODUCTION_APPROVED === "true",
      }));
    }
  }
  const award: BaseAwardProvider =
    awardMembers.length > 1
      ? new CompositeAwardProvider(awardMembers, now)
      : awardMembers.length === 1
        ? awardMembers[0]
        : new class extends BaseAwardProvider {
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
          subId: env.TRAVELPAYOUTS_SUB_ID,
          budget,
          now,
          dailyLimit: limit(env.TRAVELPAYOUTS_DAILY_CALLS, 1000),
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

export function isUsableAwardProvider(award: BaseAwardProvider): boolean {
  if (award instanceof SeatsAeroProvider) return award.isUsable;
  if (award instanceof EconoMilhaProvider) return award.isUsable;
  if (award instanceof AwardClawProvider) return award.isUsable;
  if (award instanceof CompositeAwardProvider) return award.isUsable;
  return false;
}

/** Metadados seguros (sem chaves, URLs ou segredos) sobre as fontes ativas, para a UI decidir o que exibir. */
export function describeProviderCapabilities(providers: ProviderSet, mode: "mock" | "live"): ProviderCapabilities {
  if (mode === "mock") {
    return { mode, awardLive: false, premiumCashLive: false, economyCashLive: false,
      activeAwardProvider: null, activeCashProviders: [] };
  }
  const awardLive = isUsableAwardProvider(providers.award);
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
