import { NextResponse } from "next/server";
import { feriasCacheKey, getSharedSearchCache } from "@/core/db/searchCache";
import type { FlexResult } from "@/core/flex/engine";
import { flexMonths, lastDepartureMonth, parseFlexQuery } from "@/core/flex/query";
import { flexSearchWithMonitoring } from "@/core/flex/withMonitoring";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";
import { policyBlock, refreshRoute } from "@/core/robots/engine";
import { ROBOTS } from "@/core/robots/registry";
import { defaultStore } from "@/core/robots/store";

export const maxDuration = 60;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// Coleta para as Férias flexíveis com lock/cache compartilhado no Neon PostgreSQL
// (evita duplicação de chamadas SerpAPI e garante consistência entre lambdas serverless).
export async function POST(req: Request) {
  const rl = await checkRateLimitAsync(`ferias-atualizar:${clientIpFromRequest(req)}`, { maxRequests: 8, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Muitas consultas seguidas. Aguarde alguns segundos e tente novamente." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const sp = new URL(req.url).searchParams;
  const parsed = parseFlexQuery(sp);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const q = parsed.query;
  const lastMonth = lastDepartureMonth(q.minDays);
  const allMonths = flexMonths(q).filter(month => month <= lastMonth);
  const singleMonth = sp.get("mes");
  if (singleMonth !== null && (!MONTH.test(singleMonth) || !allMonths.includes(singleMonth))) {
    return NextResponse.json({ error: "Mês solicitado inválido ou fora do período." }, { status: 400 });
  }
  const targetMonths = singleMonth ? [singleMonth] : allMonths;
  const store = defaultStore();
  const onDemand = ROBOTS.some((r) => r.collectRoute && !policyBlock(r) && !r.notReady());
  const cache = getSharedSearchCache();
  const key = feriasCacheKey(q);
  const lockKey = `refresh:flex:${q.origin}-${q.destination}:${targetMonths.join(",")}:${q.minDays}-${q.maxDays}`;

  const acquired = await cache.tryAcquireRefreshLock(lockKey, 60);
  if (!acquired) {
    const cached = await cache.get<FlexResult>(key);
    const base = cached?.payload ?? (await flexSearchWithMonitoring(store, q));
    return NextResponse.json({
      refreshed: false,
      message: "Esta rota foi atualizada há poucos minutos.",
      result: { ...base, onDemand },
      sources: [],
    });
  }

  let out: Awaited<ReturnType<typeof refreshRoute>>;
  try {
    out = await refreshRoute(ROBOTS, store, {
      origin: q.origin,
      destination: q.destination,
      months: [],
      flex: { months: targetMonths, minDays: q.minDays, maxDays: q.maxDays },
    });
    await cache.finishRefreshLock(lockKey, out.refreshed ? "ok" : "error", 15 * 60);
  } catch (error) {
    await cache.finishRefreshLock(lockKey, "error", 60);
    throw error;
  }

  const flex = await flexSearchWithMonitoring(store, q);
  if (out.refreshed || flex.windows.length > 0) {
    await cache.set({
      cacheKey: key,
      namespace: "ferias",
      originIata: q.origin,
      destinationIata: q.destination,
      payload: flex,
      sourceId: out.refreshed ? "flex-on-demand" : "flex-consolidated",
      ttlSeconds: out.refreshed ? 6 * 3600 : 3600,
    });
  }
  const result = { ...flex, onDemand };
  return NextResponse.json({
    refreshed: out.refreshed,
    message: out.message,
    result,
    sources: out.reports.map((r) => ({ robot: r.robotId, status: r.status, message: r.message })),
  });
}
