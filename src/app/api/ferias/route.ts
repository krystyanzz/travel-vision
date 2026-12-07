import { NextResponse } from "next/server";
import { feriasCacheKey, getSharedSearchCache } from "@/core/db/searchCache";
import type { FlexResult } from "@/core/flex/engine";
import { parseFlexQuery } from "@/core/flex/query";
import { flexSearchWithMonitoring } from "@/core/flex/withMonitoring";
import { policyBlock } from "@/core/robots/engine";
import { ROBOTS } from "@/core/robots/registry";
import { defaultStore } from "@/core/robots/store";

// Férias flexíveis: janelas mais baratas no período usando cache compartilhado Neon + snapshots monitorados (só preços reais).
export async function GET(req: Request) {
  const parsed = parseFlexQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const onDemand = ROBOTS.some((r) => r.collectRoute && !policyBlock(r) && !r.notReady());
  const cache = getSharedSearchCache();
  const key = feriasCacheKey(parsed.query);
  const cached = await cache.get<FlexResult>(key);
  if (cached && cached.payload.windows.length > 0) {
    return NextResponse.json({ ...cached.payload, onDemand }, { headers: { "X-TV-Cache": "HIT" } });
  }
  const result = await flexSearchWithMonitoring(defaultStore(), parsed.query);
  if (result.windows.length > 0) {
    await cache.set({
      cacheKey: key,
      namespace: "ferias",
      originIata: parsed.query.origin,
      destinationIata: parsed.query.destination,
      payload: result,
      sourceId: "flex-consolidated",
      ttlSeconds: 3600,
    });
  }
  return NextResponse.json({ ...result, onDemand }, { headers: { "X-TV-Cache": "MISS" } });
}

export const dynamic = "force-dynamic";
