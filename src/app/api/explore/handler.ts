import { exploreQuerySchema, type ErrorResponse } from "../../../core/contracts";
import { exploreCached } from "../../../core/db/explore";
import { monitoringRuntime, MonitoringUnavailable } from "../../../core/db/runtime";

export async function respondExplore(request: Request, defaultMinimum?: number) {
  const raw = Object.fromEntries(new URL(request.url).searchParams);
  if (raw.minDealScore === undefined && defaultMinimum !== undefined) raw.minDealScore = String(defaultMinimum);
  const query = exploreQuerySchema.safeParse(raw);
  if (!query.success) return failure("VALIDATION_ERROR", "Confira os filtros da busca.", 400);
  try {
    const { repo, synthetic, wake } = await monitoringRuntime();
    const response = await exploreCached(repo, synthetic, query.data);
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
