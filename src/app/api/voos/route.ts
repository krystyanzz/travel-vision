import { NextResponse } from "next/server";
import { monitoringRuntime } from "@/core/db/runtime";
import { defaultStore } from "@/core/robots/store";
import { airportsFor, searchFlights } from "@/core/search/flights";
import { mergeMonitoringAwardsIntoSearch } from "@/core/search/mergeAwards";
import { parseFlightQuery } from "@/core/search/query";

// Busca consolidada (dinheiro + milhas) a partir do banco alimentado pelos robôs e provedores de milhas ativos.
export async function GET(req: Request) {
  const parsed = parseFlightQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const base = searchFlights(defaultStore(), parsed.query);

  try {
    const runtime = await monitoringRuntime();
    if (!runtime.capabilities.awardLive) return NextResponse.json(base);
    const now = new Date();
    const routes = await runtime.repo.routeStates({
      origins: airportsFor(parsed.query.origin),
      destinations: airportsFor(parsed.query.destination),
      ...(parsed.query.cabin !== "any" ? { cabin: parsed.query.cabin } : {}),
    });
    if (!routes.length) return NextResponse.json(base);
    const [snapshotsByRoute, fx] = await Promise.all([
      Promise.all(routes.map((r) => runtime.repo.routeSnapshots(r.id))),
      runtime.repo.latestFx(now, false),
    ]);
    const snapshots = snapshotsByRoute.flat();
    return NextResponse.json(mergeMonitoringAwardsIntoSearch(base, snapshots, fx, runtime.capabilities, now));
  } catch {
    return NextResponse.json(base);
  }
}
