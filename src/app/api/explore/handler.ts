import { exploreQuerySchema, type ErrorResponse } from "../../../core/contracts";
import { exploreCached } from "../../../core/db/explore";
import { monitoringRuntime, MonitoringUnavailable } from "../../../core/db/runtime";

const demandWindowMs = 60_000;
const requestsByIp = new Map<string, number>();
let demandWindow = -1;

function canTrackDemand(request: Request, now: Date) {
  const window = Math.floor(now.getTime() / demandWindowMs);
  if (window !== demandWindow) {
    requestsByIp.clear();
    demandWindow = window;
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
  const hits = requestsByIp.get(ip) ?? 0;
  if (hits >= 10 || (!hits && requestsByIp.size >= 4096)) return false;
  requestsByIp.set(ip, hits + 1);
  return true;
}

export async function respondExplore(request: Request, defaultMinimum?: number) {
  const raw = Object.fromEntries(new URL(request.url).searchParams);
  if (raw.minDealScore === undefined && defaultMinimum !== undefined) raw.minDealScore = String(defaultMinimum);
  const query = exploreQuerySchema.safeParse(raw);
  if (!query.success) return failure("VALIDATION_ERROR", "Confira os filtros da busca.", 400);
  try {
    const { repo, synthetic, wake, ensureLiveSearch } = await monitoringRuntime();
    const now = new Date();
    const trackDemand = canTrackDemand(request, now);
    let response = await exploreCached(repo, synthetic, query.data, now, trackDemand);
    if (
      !synthetic &&
      response.items.length === 0 &&
      !query.data.cursor &&
      trackDemand &&
      ((query.data.origins?.length ?? 0) > 0 || (query.data.destinations?.length ?? 0) > 0)
    ) {
      await ensureLiveSearch(query.data.origins, query.data.destinations);
      response = await exploreCached(repo, synthetic, query.data, new Date(), false);
    }
    if (response.cache.refreshQueued) wake();
    return Response.json(response, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof MonitoringUnavailable) return failure("PROVIDER_ERROR", error.message, 503);
    console.error("Falha ao consultar o cache de voos.");
    return failure("INTERNAL_ERROR", "Não foi possível consultar as tarifas.", 500);
  }
}

function failure(code: ErrorResponse["error"]["code"], message: string, status: number) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status });
}
