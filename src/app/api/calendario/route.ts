import { SALES_WINDOW_MESSAGE, salesEnd } from "@/core/search/query";
import { NextResponse } from "next/server";
import { calendarioCacheKey, getSharedSearchCache } from "@/core/db/searchCache";
import { refreshRoute } from "@/core/robots/engine";
import { ROBOTS } from "@/core/robots/registry";
import { defaultStore } from "@/core/robots/store";
import { dayPricesWithMonitoring } from "@/core/search/monitoringCalendar";

// Menor preço real por dia (só ida), nos dois sentidos, combinando cache compartilhado Neon + monitoramento + robôs.
const IATA = /^[A-Z]{3}$/;
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

interface CalendarPayload {
  ida: Record<string, number>;
  volta: Record<string, number>;
}

export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const de = (p.get("de") ?? "").toUpperCase();
  const para = (p.get("para") ?? "").toUpperCase();
  const requested = (p.get("meses") ?? "").split(",").filter((m) => MONTH.test(m)).slice(0, 3);
  if (!IATA.test(de) || !IATA.test(para) || de === para || !requested.length) {
    return NextResponse.json({ error: "Parâmetros inválidos" }, { status: 400 });
  }

  const now = new Date();
  const first = now.toISOString().slice(0, 7);
  const last = salesEnd(now).slice(0, 7);
  const meses = requested.filter(month => month >= first && month <= last);
  if (!meses.length) return NextResponse.json({ error: SALES_WINDOW_MESSAGE }, { status: 400 });

  const store = defaultStore();
  const cache = getSharedSearchCache();
  const key = calendarioCacheKey(de, para, meses);
  const wantRefresh = p.get("atualizar") === "1";

  const cached = await cache.get<CalendarPayload>(key);
  if (cached && !wantRefresh && (Object.keys(cached.payload.ida).length || Object.keys(cached.payload.volta).length)) {
    return NextResponse.json({ ...cached.payload, refreshed: false }, { headers: { "X-TV-Cache": "HIT" } });
  }

  let [ida, volta] = await Promise.all([
    dayPricesWithMonitoring(store, de, para, meses),
    dayPricesWithMonitoring(store, para, de, meses),
  ]);

  let refreshed = false;
  if (wantRefresh) {
    const missingMonths = (prices: Record<string, number>) =>
      meses.filter((m) => !Object.keys(prices).some((d) => d.startsWith(`${m}-`)));
    const pendingIda = missingMonths(ida);
    const pendingVolta = missingMonths(volta);
    if (pendingIda.length || pendingVolta.length) {
      const lockKey = `refresh:${key}`;
      const acquired = await cache.tryAcquireRefreshLock(lockKey, 60);
      if (acquired) {
        try {
          if (pendingIda.length) {
            refreshed = (await refreshRoute(ROBOTS, store, { origin: de, destination: para, months: pendingIda })).refreshed || refreshed;
          }
          if (pendingVolta.length) {
            refreshed = (await refreshRoute(ROBOTS, store, { origin: para, destination: de, months: pendingVolta })).refreshed || refreshed;
          }
          await cache.finishRefreshLock(lockKey, refreshed ? "ok" : "error", 15 * 60);
        } catch (error) {
          await cache.finishRefreshLock(lockKey, "error", 60);
          throw error;
        }
        [ida, volta] = await Promise.all([
          dayPricesWithMonitoring(store, de, para, meses),
          dayPricesWithMonitoring(store, para, de, meses),
        ]);
      } else if (cached) {
        ida = { ...cached.payload.ida, ...ida };
        volta = { ...cached.payload.volta, ...volta };
      }
    }
  }

  if (Object.keys(ida).length || Object.keys(volta).length) {
    await cache.set({
      cacheKey: key,
      namespace: "calendario",
      originIata: de,
      destinationIata: para,
      payload: { ida, volta },
      sourceId: refreshed ? "calendar-refresh" : "calendar-consolidated",
      ttlSeconds: 6 * 3600,
    });
  }
  return NextResponse.json({ ida, volta, refreshed }, { headers: { "X-TV-Cache": "MISS" } });
}
