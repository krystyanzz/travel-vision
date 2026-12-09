import { awardSearchQuerySchema, type ErrorResponse } from "@/core/contracts";
import {
  getCommunityReportsStore,
  hashRateLimitClient,
  primaryAirportForPlace,
  searchAwardsV2,
  type CommunityReportsStore,
} from "@/core/awards";
import { monitoringRuntime, MonitoringUnavailable } from "@/core/db/runtime";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";

export const dynamic = "force-dynamic";

function failure(code: ErrorResponse["error"]["code"], message: string, status: number) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status });
}

export async function GET(request: Request) {
  const now = new Date();
  const rl = await checkRateLimitAsync(`awards-v2-search:${hashRateLimitClient(clientIpFromRequest(request))}`, {
    maxRequests: 60,
    windowMs: 60_000,
    nowMs: now.getTime(),
  });
  if (!rl.allowed) {
    return failure("RATE_LIMITED", "Muitas consultas em sequência. Tente novamente em instantes.", 429);
  }

  const raw = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = awardSearchQuerySchema.safeParse(raw);
  if (!parsed.success || primaryAirportForPlace(parsed.data.origin) === primaryAirportForPlace(parsed.data.destination)) {
    return failure(
      "VALIDATION_ERROR",
      "Informe origin e destination (códigos IATA de 3 letras diferentes) e filtros válidos.",
      400,
    );
  }

  try {
    const { repo, capabilities } = await monitoringRuntime();
    let communityStore: CommunityReportsStore | undefined;
    try {
      communityStore = getCommunityReportsStore();
    } catch {
      communityStore = undefined;
    }
    const payload = await searchAwardsV2(parsed.data, { repo, communityStore, capabilities, now });
    return Response.json(payload, {
      headers: { "Cache-Control": "public, max-age=15, s-maxage=0, must-revalidate" },
    });
  } catch (error) {
    if (error instanceof MonitoringUnavailable) {
      return failure("PROVIDER_ERROR", error.message, 503);
    }
    console.error("Falha ao consultar /api/v2/awards/search.");
    return failure("INTERNAL_ERROR", "Não foi possível consultar o motor de resgates.", 500);
  }
}
