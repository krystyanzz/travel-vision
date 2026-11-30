import type { FxRates, NormalizedAwardFare, ProviderCapabilities } from "../contracts";
import { convertToBrl, round2 } from "../cpm/engine";
import type { SnapshotRecord } from "../db/repository";
import { LOYALTY_PROGRAMS } from "../partners/data";
import { airlineName } from "../partners/partners";
import type { Availability } from "../robots/types";
import { airportsFor, type FlightResult, type SearchResponse, type Trip, type TripLeg } from "./flights";

const RECENT_MS = 6 * 3_600_000;

const AVAIL_MAP: Record<NormalizedAwardFare["availability"], Availability> = {
  confirmed: "confirmada",
  cached: "nao_confirmada",
  historical: "historico",
  unconfirmed: "nao_confirmada",
  mock: "estimativa",
};

const PROGRAM_ALIAS_TO_MODALITY: Record<string, string> = {
  latam_pass: "latampass",
  azul_fidelidade: "azul",
  avios: "iberia",
};

function programLabel(slug: string): string {
  const modId = PROGRAM_ALIAS_TO_MODALITY[slug] ?? slug;
  return LOYALTY_PROGRAMS.find((p) => p.id === modId || p.id === slug)?.name ?? slug;
}

function taxesToBrl(fare: NormalizedAwardFare, fx: FxRates, now: Date): number | null {
  if (!fare.taxes) return null;
  const converted = convertToBrl(fare.taxes, fx, now, false);
  return converted.amount == null ? null : round2(converted.amount);
}

/**
 * Integra snapshots reais de milhas (Seats.aero / EconoMilha / AwardClaw) do MonitoringRuntime
 * à resposta da busca consolidada (`/api/voos`), mantendo 100% de fidelidade: nunca mistura mocks,
 * nunca chuta câmbio sem PTAX e atualiza o status das modalidades de milhas com transparência.
 */
export function mergeMonitoringAwardsIntoSearch(
  response: SearchResponse,
  snapshots: SnapshotRecord[],
  fx: FxRates,
  capabilities: ProviderCapabilities,
  now = new Date(),
): SearchResponse {
  if (!capabilities.awardLive || !snapshots.length || !response.legs.length) return response;

  const ida = response.legs[0];
  const validOrigins = new Set(airportsFor(response.query.origin));
  const validDestinations = new Set(airportsFor(response.query.destination));

  const matching = snapshots.filter((snap) => {
    const f = snap.fare;
    if (f.kind !== "award" || f.isSynthetic) return false;
    if (!validOrigins.has(f.origin) || !validDestinations.has(f.destination)) return false;
    if (f.departDate !== response.query.departDate) return false;
    if (response.query.cabin !== "any" && f.cabin !== response.query.cabin) return false;
    return f.miles > 0;
  });

  if (!matching.length) return response;

  const cheapestCash = ida.results
    .filter((r) => r.kind === "cash" && r.brl !== null)
    .map((r) => r.brl!.amount)
    .sort((a, b) => a - b)[0] ?? null;

  const existingKeys = new Set(ida.results.map((r) => r.key));
  const addedResults: FlightResult[] = [];
  const addedTrips: Trip[] = [];
  const programUpdatedAt = new Map<string, string>();
  const programCounts = new Map<string, number>();

  for (const snap of matching) {
    const f = snap.fare as NormalizedAwardFare;
    const key = `v2:${f.providerId}:${f.sourceKey}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);

    const taxesBrl = taxesToBrl(f, fx, now);
    const valuePerThousand =
      cheapestCash != null && taxesBrl != null && f.miles > 0
        ? round2((cheapestCash - taxesBrl) / (f.miles / 1000))
        : null;
    const carrier = f.operatingCarriers[0] ?? null;
    const carrierName = carrier ? airlineName(carrier) : null;
    const pName = programLabel(f.program);
    const availability = AVAIL_MAP[f.availability];
    const observedMs = Date.parse(f.observedAt);
    const recent = Number.isFinite(observedMs) && now.getTime() - observedMs <= RECENT_MS;
    const deepLink = f.deepLink ?? null;

    const resultRow: FlightResult = {
      key,
      sourceId: f.providerId,
      kind: "award",
      origin: f.origin,
      destination: f.destination,
      departDate: f.departDate,
      departAt: null,
      arriveAt: null,
      returnDate: null,
      returnAt: null,
      carrier,
      flightNumbers: f.flightNumbers.length ? f.flightNumbers.join(", ") : null,
      stops: f.stops ?? null,
      durationMin: f.durationMin ?? null,
      returnStops: null,
      returnDurationMin: null,
      cabin: f.cabin,
      program: f.program,
      cashAmount: null,
      cashCurrency: null,
      miles: f.miles,
      taxesAmount: f.taxes?.amount ?? null,
      taxesCurrency: f.taxes?.currency ?? null,
      seller: null,
      availability,
      deepLink,
      observedAt: f.observedAt,
      recent,
      opportunity: snap.scoring.dealScore.total >= 70,
      leg: "ida",
      carrierName,
      programName: pName,
      brl: null,
      taxesBrl,
      valuePerThousand,
    };
    addedResults.push(resultRow);

    const outLeg: TripLeg = {
      origin: f.origin,
      destination: f.destination,
      date: f.departDate,
      departAt: null,
      arriveAt: null,
      durationMin: f.durationMin ?? null,
      stops: f.stops ?? null,
      carrier,
      carrierName,
      flightNumbers: resultRow.flightNumbers,
      cabin: f.cabin,
    };

    if (!response.query.returnDate) {
      addedTrips.push({
        id: key,
        kind: "award",
        ticket: "so_ida",
        out: outLeg,
        back: null,
        totalBrl: null,
        totalMiles: f.miles,
        taxesBrl,
        totalDurationMin: f.durationMin ?? null,
        program: f.program,
        programName: pName,
        availability,
        observedAt: f.observedAt,
        recent,
        opportunity: resultRow.opportunity,
        offers: [
          {
            key,
            sourceId: f.providerId,
            seller: null,
            url: deepLink,
            brl: null,
            fx: null,
            cashAmount: null,
            cashCurrency: null,
            miles: f.miles,
            taxesBrl,
            observedAt: f.observedAt,
          },
        ],
        alsoFrom: [],
      });
    }

    const modId = PROGRAM_ALIAS_TO_MODALITY[f.program] ?? f.program;
    programCounts.set(modId, (programCounts.get(modId) ?? 0) + 1);
    const prevTs = programUpdatedAt.get(modId);
    if (!prevTs || f.observedAt > prevTs) programUpdatedAt.set(modId, f.observedAt);
  }

  const modalities = response.modalities.map((m) => {
    if (m.kind !== "award") return m;
    const count = programCounts.get(m.id);
    if (!count) return m;
    return {
      ...m,
      status: "com_resultados" as const,
      detail: `${count} ${count === 1 ? "resgate encontrado" : "resgates encontrados"}`,
      updatedAt: programUpdatedAt.get(m.id) ?? m.updatedAt,
    };
  });

  const nextLegs = response.legs.map((leg, idx) =>
    idx === 0 ? { ...leg, results: [...leg.results, ...addedResults] } : leg,
  );

  return {
    ...response,
    legs: nextLegs,
    trips: [...response.trips, ...addedTrips],
    modalities,
  };
}
