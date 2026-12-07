import { monitoringRuntime } from "../db/runtime";
import type { MonitoringRepository, SnapshotRecord } from "../db/repository";
import type { Store } from "../robots/store";
import { airportsFor } from "../search/flights";
import { addDays, computeWindows, type FlexQuery, type FlexResult, type OneWayPrice } from "./engine";
import { loadFlexData } from "./load";

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function snapshotsToOneWay(snapshots: SnapshotRecord[], from: string, to: string, directOnly: boolean): OneWayPrice[] {
  const out: OneWayPrice[] = [];
  for (const snap of snapshots) {
    const fare = snap.fare;
    if (fare.kind !== "cash" || fare.returnDate) continue;
    if (fare.departDate < from || fare.departDate > to) continue;
    if (directOnly && fare.stops !== 0) continue;
    const brl = snap.scoring.pricing.cashBrl;
    if (brl == null || brl <= 0) continue;
    out.push({
      date: fare.departDate,
      brl,
      stops: fare.stops ?? null,
      carrier: fare.operatingCarriers[0] ?? null,
      sourceId: fare.providerId,
      observedAt: fare.observedAt,
      key: snap.fingerprint,
    });
  }
  return out;
}

export interface FlexMonitoringOptions {
  repo?: MonitoringRepository;
  synthetic?: boolean;
  today?: string;
}

/**
 * Executa a busca de férias flexíveis combinando o SQLite local com os snapshots reais
 * monitorados no PostgreSQL (Neon), garantindo resultados imediatos mesmo em cold start serverless.
 */
export async function flexSearchWithMonitoring(
  store: Store,
  q: FlexQuery,
  options: FlexMonitoringOptions = {},
): Promise<FlexResult> {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const data = loadFlexData(store, q);
  try {
    let repo = options.repo;
    let synthetic = options.synthetic ?? false;
    if (!repo) {
      const runtime = await monitoringRuntime();
      if (!runtime.capabilities.economyCashLive && !runtime.capabilities.premiumCashLive) {
        return computeWindows(q, data, today);
      }
      repo = runtime.repo;
      synthetic = runtime.synthetic;
    }

    const from = `${q.fromMonth}-01`;
    const to = lastDayOfMonth(q.toMonth);
    const revTo = addDays(to, q.maxDays);
    const origins = airportsFor(q.origin);
    const destinations = airportsFor(q.destination);

    const [fwdSnaps, revSnaps] = await Promise.all([
      repo.listSnapshots({
        origins,
        destinations,
        mode: "cash",
        departFrom: from,
        departTo: to,
        directOnly: q.directOnly || undefined,
        limit: 400,
        lookahead: false,
        synthetic,
        today,
      }),
      repo.listSnapshots({
        origins: destinations,
        destinations: origins,
        mode: "cash",
        departFrom: from,
        departTo: revTo,
        directOnly: q.directOnly || undefined,
        limit: 400,
        lookahead: false,
        synthetic,
        today,
      }),
    ]);

    const extraOut = snapshotsToOneWay(fwdSnaps, from, to, q.directOnly === true);
    const extraIn = snapshotsToOneWay(revSnaps, from, revTo, q.directOnly === true);

    return computeWindows(
      q,
      {
        outbound: [...data.outbound, ...extraOut],
        inbound: [...data.inbound, ...extraIn],
        roundTrips: data.roundTrips,
      },
      today,
    );
  } catch {
    return computeWindows(q, data, today);
  }
}
