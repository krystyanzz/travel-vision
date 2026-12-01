import { NextResponse } from "next/server";
import { flexSearch } from "@/core/flex/load";
import { flexMonths, parseFlexQuery } from "@/core/flex/query";
import { policyBlock, refreshRoute } from "@/core/robots/engine";
import { ROBOTS } from "@/core/robots/registry";
import { defaultStore } from "@/core/robots/store";

export const maxDuration = 60;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

// Coleta para as Férias flexíveis e devolve o resultado atualizado na mesma resposta
// (evita novo GET e garante consistência em ambientes serverless).
export async function POST(req: Request) {
  const sp = new URL(req.url).searchParams;
  const parsed = parseFlexQuery(sp);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const q = parsed.query;
  const allMonths = flexMonths(q);
  const singleMonth = sp.get("mes");
  const targetMonths = singleMonth && MONTH.test(singleMonth) && allMonths.includes(singleMonth) ? [singleMonth] : allMonths;
  const store = defaultStore();
  const out = await refreshRoute(ROBOTS, store, {
    origin: q.origin,
    destination: q.destination,
    months: [],
    flex: { months: targetMonths, minDays: q.minDays, maxDays: q.maxDays },
  });
  const onDemand = ROBOTS.some((r) => r.collectRoute && !policyBlock(r) && !r.notReady());
  const result = { ...flexSearch(store, q), onDemand };
  return NextResponse.json({
    refreshed: out.refreshed,
    message: out.message,
    result,
    sources: out.reports.map((r) => ({ robot: r.robotId, status: r.status, message: r.message })),
  });
}
