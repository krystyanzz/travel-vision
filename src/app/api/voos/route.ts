import { NextResponse } from "next/server";
import { defaultStore } from "@/core/robots/store";
import { parseFlightQuery } from "@/core/search/query";
import { searchWithMonitoringAwards } from "@/core/search/withMonitoringAwards";

// Busca consolidada (dinheiro + milhas) a partir do banco alimentado pelos robôs e provedores de milhas ativos.
export async function GET(req: Request) {
  const parsed = parseFlightQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const response = await searchWithMonitoringAwards(defaultStore(), parsed.query);
  return NextResponse.json(response);
}
