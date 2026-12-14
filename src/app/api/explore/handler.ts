import { SALES_WINDOW_MESSAGE } from "../../../core/search/query";
import { exploreQuerySchema, type ErrorResponse, type ExploreQuery, type ExploreResponse,
  type ProviderCapabilities } from "../../../core/contracts";
import { exploreCached } from "../../../core/db/explore";
import type { MonitoringRepository } from "../../../core/db/repository";
import { monitoringRuntime, MonitoringUnavailable } from "../../../core/db/runtime";
import { checkRateLimitAsync, clientIpFromRequest } from "../../../core/http/rateLimit";

async function canTrackDemand(request: Request, now: Date): Promise<boolean> {
  const rl = await checkRateLimitAsync(`explore-demand:${clientIpFromRequest(request)}`, {
    maxRequests: 10,
    windowMs: 60_000,
    nowMs: now.getTime(),
  });
  return rl.allowed;
}

/**
 * Decide se vale acionar a busca ao vivo sob demanda: milhas (Seats.aero) quando o usuário pede milhas,
 * cabines premium ou programas e ainda não há resgates no cache; dinheiro premium (SerpApi/SearchApi) só
 * para Executiva/Premium/Primeira com destino concreto; econômica quando a busca específica veio vazia.
 */
export function needsLiveSearch(query: ExploreQuery, response: ExploreResponse, capabilities: ProviderCapabilities): boolean {
  const scoped = (query.origins?.length ?? 0) > 0 || (query.destinations?.length ?? 0) > 0;
  const premiumCabin = !!query.cabin && query.cabin !== "economy";
  const hasAward = response.items.some(item => item.kind === "award");
  const hasCash = response.items.some(item => item.kind === "cash");
  const wantsAward = capabilities.awardLive && query.mode !== "cash" && !hasAward
    && (scoped || premiumCabin || query.mode === "award" || (query.programs?.length ?? 0) > 0);
  const wantsPremiumCash = capabilities.premiumCashLive && premiumCabin && query.mode !== "award" && !hasCash
    && (query.destinations?.length ?? 0) > 0;
  const wantsEconomy = capabilities.economyCashLive && response.items.length === 0 && scoped
    && query.mode !== "award" && !premiumCabin;
  return wantsAward || wantsPremiumCash || wantsEconomy;
}

/**
 * Quando `/api/deals` aplica o corte padrão (`minDealScore=70`) sem histórico P50 acumulado
 * (fase bootstrap em dinheiro), evita devolver lista vazia fazendo fallback transparente para
 * as melhores ofertas disponíveis no ranking — preservando filtros explícitos do chamador.
 */
export async function exploreWithDefaultDealFallback(
  repo: MonitoringRepository,
  synthetic: boolean,
  filters: ExploreQuery,
  now: Date,
  trackDemand: boolean,
  capabilities: ProviderCapabilities,
  usedDefaultMinimum: boolean,
): Promise<ExploreResponse> {
  const response = await exploreCached(repo, synthetic, filters, now, trackDemand, capabilities);
  if (usedDefaultMinimum && filters.minDealScore !== undefined && response.items.length === 0
      && (!filters.cursor || Number(filters.cursor.split(":")[0]) < filters.minDealScore)) {
    const fallback = await exploreCached(repo, synthetic, { ...filters, minDealScore: undefined }, now, false, capabilities);
    return {
      ...fallback,
      minimumRelaxed: true,
    };
  }
  return response;
}

export async function respondExplore(request: Request, defaultMinimum?: number) {
  const raw = Object.fromEntries(new URL(request.url).searchParams);
  const usedDefaultMinimum = raw.minDealScore === undefined && defaultMinimum !== undefined;
  if (usedDefaultMinimum) raw.minDealScore = String(defaultMinimum);
  const query = exploreQuerySchema.safeParse(raw);
  if (!query.success) {
    const dateIssue = query.error.issues.some(issue => ["departFrom", "departTo"].includes(String(issue.path[0])));
    return failure("VALIDATION_ERROR", dateIssue ? SALES_WINDOW_MESSAGE : "Confira os filtros da busca e a ordem das datas.", 400);
  }
  try {
    const { repo, synthetic, wake, ensureLiveSearch, capabilities } = await monitoringRuntime();
    const now = new Date();
    const filters = query.data;
    const trackDemand = filters.cursor ? false : await canTrackDemand(request, now);
    let response = await exploreWithDefaultDealFallback(
      repo, synthetic, filters, now, trackDemand, capabilities, usedDefaultMinimum,
    );
    if (!synthetic && !filters.cursor && trackDemand && needsLiveSearch(filters, response, capabilities)) {
      await ensureLiveSearch(filters.origins, filters.destinations, {
        cabin: filters.cabin, mode: filters.mode, departFrom: filters.departFrom, departTo: filters.departTo,
      });
      response = await exploreWithDefaultDealFallback(
        repo, synthetic, filters, new Date(), false, capabilities, usedDefaultMinimum,
      );
    }
    if (response.cache.refreshQueued) wake();
    return Response.json(response, { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=120" } });
  } catch (error) {
    if (error instanceof MonitoringUnavailable) return failure("PROVIDER_ERROR", error.message, 503);
    console.error("Falha ao consultar o cache de voos.");
    return failure("INTERNAL_ERROR", "Não foi possível consultar as tarifas.", 500);
  }
}

function failure(code: ErrorResponse["error"]["code"], message: string, status: number) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status });
}
