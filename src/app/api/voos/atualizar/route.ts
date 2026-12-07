import { NextResponse } from "next/server";
import { getSharedSearchCache, voosCacheKey } from "@/core/db/searchCache";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";
import { refreshRoute } from "@/core/robots/engine";
import { ROBOTS } from "@/core/robots/registry";
import { defaultStore } from "@/core/robots/store";
import type { SearchResponse } from "@/core/search/flights";
import { parseFlightQuery } from "@/core/search/query";
import { searchWithMonitoringAwards } from "@/core/search/withMonitoringAwards";

export const maxDuration = 60;

// Atualização sob demanda com trava/cooldown distribuído no Neon PostgreSQL para proteger a cota SerpAPI
// e compartilhar resultados entre todas as instâncias serverless da Vercel.
export async function POST(req: Request) {
  const rl = await checkRateLimitAsync(`voos-atualizar:${clientIpFromRequest(req)}`, { maxRequests: 10, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Muitas atualizações seguidas. Aguarde alguns segundos e tente novamente." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const parsed = parseFlightQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const q = parsed.query;
  const store = defaultStore();
  const cache = getSharedSearchCache();
  const key = voosCacheKey(q);
  const lockKey = `refresh:${key}`;

  const acquired = await cache.tryAcquireRefreshLock(lockKey, 60);
  if (!acquired) {
    const cached = await cache.get<SearchResponse>(key);
    const search = cached?.payload ?? (await searchWithMonitoringAwards(store, q));
    return NextResponse.json({
      refreshed: false,
      message: "Esta rota foi atualizada há poucos minutos.",
      search,
    });
  }

  let refreshed = false;
  let message = "As fontes não responderam agora.";
  try {
    const roundTrip = q.returnDate ? { departMonth: q.departDate.slice(0, 7), returnMonth: q.returnDate.slice(0, 7) } : undefined;
    const out = await refreshRoute(ROBOTS, store, {
      origin: q.origin,
      destination: q.destination,
      months: [q.departDate.slice(0, 7)],
      dates: [q.departDate],
      roundTrip,
    });
    let back = null;
    if (q.returnDate && out.reports.length) {
      // volta como só ida também: permite montar ida + volta com dois bilhetes
      back = await refreshRoute(ROBOTS, store, {
        origin: q.destination,
        destination: q.origin,
        months: [q.returnDate.slice(0, 7)],
        dates: [q.returnDate],
      });
    }
    refreshed = out.refreshed || !!back?.refreshed;
    message = out.message;
    await cache.finishRefreshLock(lockKey, refreshed ? "ok" : "error", 15 * 60);
  } catch (error) {
    await cache.finishRefreshLock(lockKey, "error", 60);
    throw error;
  }

  const search = await searchWithMonitoringAwards(store, q);
  if (refreshed || search.trips.length > 0) {
    await cache.set({
      cacheKey: key,
      namespace: "voos",
      originIata: q.origin,
      destinationIata: q.destination,
      payload: search,
      sourceId: refreshed ? "on-demand-refresh" : "search-consolidated",
      ttlSeconds: refreshed ? 2 * 3600 : 1800,
    });
  }
  return NextResponse.json({ refreshed, message, search });
}
