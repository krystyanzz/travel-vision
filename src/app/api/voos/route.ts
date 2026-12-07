import { NextResponse } from "next/server";
import { getSharedSearchCache, voosCacheKey } from "@/core/db/searchCache";
import { defaultStore } from "@/core/robots/store";
import type { SearchResponse } from "@/core/search/flights";
import { parseFlightQuery } from "@/core/search/query";
import { searchWithMonitoringAwards } from "@/core/search/withMonitoringAwards";

// Busca consolidada (dinheiro + milhas) com cache compartilhado no Neon PostgreSQL + base de robôs e snapshots.
export async function GET(req: Request) {
  const parsed = parseFlightQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const cache = getSharedSearchCache();
  const key = voosCacheKey(parsed.query);
  const cached = await cache.get<SearchResponse>(key);
  if (cached && cached.payload.trips.length > 0) {
    return NextResponse.json(cached.payload, { headers: { "X-TV-Cache": "HIT" } });
  }
  const response = await searchWithMonitoringAwards(defaultStore(), parsed.query);
  if (response.trips.length > 0) {
    await cache.set({
      cacheKey: key,
      namespace: "voos",
      originIata: parsed.query.origin,
      destinationIata: parsed.query.destination,
      payload: response,
      sourceId: "search-consolidated",
      ttlSeconds: 1800,
    });
  }
  return NextResponse.json(response, { headers: { "X-TV-Cache": "MISS" } });
}
