import { NextResponse } from "next/server";
import { checkRateLimit, clientIpFromRequest } from "@/core/http/rateLimit";
import { refreshRoute } from "@/core/robots/engine";
import { ROBOTS } from "@/core/robots/registry";
import { defaultStore } from "@/core/robots/store";
import { parseFlightQuery } from "@/core/search/query";
import { searchWithMonitoringAwards } from "@/core/search/withMonitoringAwards";

export const maxDuration = 60;

// Atualização sob demanda: pede às fontes conectadas os preços da rota e dos meses buscados
// e devolve a busca já atualizada na mesma resposta (evita divergência de /tmp em serverless).
export async function POST(req: Request) {
  const rl = checkRateLimit(`voos-atualizar:${clientIpFromRequest(req)}`, { maxRequests: 10, windowMs: 60_000 });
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
  const roundTrip = q.returnDate ? { departMonth: q.departDate.slice(0, 7), returnMonth: q.returnDate.slice(0, 7) } : undefined;
  const out = await refreshRoute(ROBOTS, store, { origin: q.origin, destination: q.destination, months: [q.departDate.slice(0, 7)], dates: [q.departDate], roundTrip });
  let back = null;
  if (q.returnDate && out.reports.length) {
    // volta como só ida também: permite montar ida + volta com dois bilhetes
    back = await refreshRoute(ROBOTS, store, { origin: q.destination, destination: q.origin, months: [q.returnDate.slice(0, 7)], dates: [q.returnDate] });
  }
  const refreshed = out.refreshed || !!back?.refreshed;
  const search = await searchWithMonitoringAwards(store, q);
  return NextResponse.json({ refreshed, message: out.message, search });
}
