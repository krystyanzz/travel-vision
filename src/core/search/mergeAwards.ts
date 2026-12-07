import type { FxRates, NormalizedAwardFare, NormalizedCashFare, ProviderCapabilities } from "../contracts";
import { convertToBrl, round2 } from "../cpm/engine";
import type { SnapshotRecord } from "../db/repository";
import { LOYALTY_PROGRAMS } from "../partners/data";
import { airlineName } from "../partners/partners";
import type { Availability } from "../robots/types";
import {
  airportsFor,
  buildTwoTicketTrips,
  mergeSameTrips,
  type FlightResult,
  type LegResult,
  type SearchResponse,
  type Trip,
  type TripLeg,
} from "./flights";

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

function cashPriceToBrl(fare: NormalizedCashFare, fx: FxRates, now: Date): number | null {
  const converted = convertToBrl(fare.price, fx, now, false);
  return converted.amount == null ? null : round2(converted.amount);
}

interface LegMergeOutput {
  addedOneWayResults: FlightResult[];
  addedDirectTrips: Trip[];
  latestCashObservedAt: string | null;
  programUpdatedAt: Map<string, string>;
}

function convertSnapshotsForLeg(
  leg: LegResult,
  snapshots: SnapshotRecord[],
  validOrigins: Set<string>,
  validDestinations: Set<string>,
  targetDate: string,
  matchReturnDate: string | null,
  cabin: SearchResponse["query"]["cabin"],
  fx: FxRates,
  capabilities: ProviderCapabilities,
  now: Date,
): LegMergeOutput {
  const cashLive = capabilities.economyCashLive || capabilities.premiumCashLive;
  const existingKeys = new Set(leg.results.map((r) => r.key));
  const addedOneWayResults: FlightResult[] = [];
  const addedDirectTrips: Trip[] = [];
  const programUpdatedAt = new Map<string, string>();
  let latestCashObservedAt: string | null = null;

  const matchingCash = cashLive
    ? snapshots.filter((snap) => {
        const f = snap.fare;
        if (f.kind !== "cash" || f.isSynthetic) return false;
        if (!validOrigins.has(f.origin) || !validDestinations.has(f.destination)) return false;
        if (f.departDate !== targetDate) return false;
        if (f.returnDate) {
          if (!matchReturnDate || f.returnDate !== matchReturnDate) return false;
        }
        if (cabin !== "any" && f.cabin !== cabin) return false;
        return f.price.amount > 0;
      })
    : [];

  const matchingAwards = capabilities.awardLive
    ? snapshots.filter((snap) => {
        const f = snap.fare;
        if (f.kind !== "award" || f.isSynthetic) return false;
        if (!validOrigins.has(f.origin) || !validDestinations.has(f.destination)) return false;
        if (f.departDate !== targetDate) return false;
        if (cabin !== "any" && f.cabin !== cabin) return false;
        return f.miles > 0;
      })
    : [];

  for (const snap of matchingCash) {
    const f = snap.fare as NormalizedCashFare;
    const key = `v2:${f.providerId}:${f.sourceKey}`;
    if (existingKeys.has(key)) continue;
    const brlAmount = cashPriceToBrl(f, fx, now);
    if (brlAmount == null) continue;
    existingKeys.add(key);

    const carrier = f.operatingCarriers[0] ?? null;
    const carrierName = carrier ? airlineName(carrier) : null;
    const availability = AVAIL_MAP[f.availability];
    const observedMs = Date.parse(f.observedAt);
    const recent = Number.isFinite(observedMs) && now.getTime() - observedMs <= RECENT_MS;
    const flightNumbers = f.flightNumbers.length ? f.flightNumbers.join("+") : null;
    const opportunity = snap.scoring.dealScore.total >= 70;

    const resultRow: FlightResult = {
      key,
      sourceId: f.providerId,
      kind: "cash",
      origin: f.origin,
      destination: f.destination,
      departDate: f.departDate,
      departAt: f.departAt ?? null,
      arriveAt: f.arriveAt ?? null,
      returnDate: f.returnDate ?? null,
      returnAt: null,
      carrier,
      flightNumbers,
      stops: f.stops ?? null,
      durationMin: f.durationMin ?? null,
      returnStops: null,
      returnDurationMin: null,
      cabin: f.cabin,
      program: null,
      cashAmount: f.price.amount,
      cashCurrency: f.price.currency,
      miles: null,
      taxesAmount: null,
      taxesCurrency: null,
      seller: null,
      availability,
      deepLink: f.deepLink ?? null,
      observedAt: f.observedAt,
      recent,
      opportunity,
      leg: leg.leg,
      carrierName,
      programName: null,
      brl: { amount: brlAmount, fx: null },
      taxesBrl: null,
      valuePerThousand: null,
    };

    if (!latestCashObservedAt || f.observedAt > latestCashObservedAt) latestCashObservedAt = f.observedAt;

    if (f.returnDate) {
      const outLeg: TripLeg = {
        origin: f.origin,
        destination: f.destination,
        date: f.departDate,
        departAt: f.departAt ?? null,
        arriveAt: f.arriveAt ?? null,
        durationMin: f.durationMin ?? null,
        stops: f.stops ?? null,
        carrier,
        carrierName,
        flightNumbers,
        cabin: f.cabin,
      };
      const backLeg: TripLeg = {
        origin: f.destination,
        destination: f.origin,
        date: f.returnDate,
        departAt: null,
        arriveAt: null,
        durationMin: null,
        stops: null,
        carrier,
        carrierName,
        flightNumbers: null,
        cabin: f.cabin,
      };
      addedDirectTrips.push({
        id: key,
        kind: "cash",
        ticket: "ida_e_volta",
        out: outLeg,
        back: backLeg,
        totalBrl: brlAmount,
        totalMiles: null,
        taxesBrl: null,
        totalDurationMin: f.durationMin ?? null,
        program: null,
        programName: null,
        availability,
        observedAt: f.observedAt,
        recent,
        opportunity,
        offers: [
          {
            key,
            sourceId: f.providerId,
            seller: null,
            url: f.deepLink ?? null,
            brl: brlAmount,
            fx: null,
            cashAmount: f.price.amount,
            cashCurrency: f.price.currency,
            miles: null,
            taxesBrl: null,
            observedAt: f.observedAt,
          },
        ],
        alsoFrom: [],
      });
    } else {
      addedOneWayResults.push(resultRow);
    }
  }

  const cheapestCash =
    [...leg.results, ...addedOneWayResults]
      .filter((r) => r.kind === "cash" && r.brl !== null)
      .map((r) => r.brl!.amount)
      .sort((a, b) => a - b)[0] ?? null;

  for (const snap of matchingAwards) {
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
      leg: leg.leg,
      carrierName,
      programName: pName,
      brl: null,
      taxesBrl,
      valuePerThousand,
    };
    addedOneWayResults.push(resultRow);

    const modId = PROGRAM_ALIAS_TO_MODALITY[f.program] ?? f.program;
    const prevTs = programUpdatedAt.get(modId);
    if (!prevTs || f.observedAt > prevTs) programUpdatedAt.set(modId, f.observedAt);
  }

  return { addedOneWayResults, addedDirectTrips, latestCashObservedAt, programUpdatedAt };
}

function oneWayTripFromResult(f: FlightResult): Trip {
  return {
    id: f.key,
    kind: f.kind,
    ticket: "so_ida",
    out: {
      origin: f.origin,
      destination: f.destination,
      date: f.departDate,
      departAt: f.departAt,
      arriveAt: f.arriveAt,
      durationMin: f.durationMin,
      stops: f.stops,
      carrier: f.carrier,
      carrierName: f.carrierName,
      flightNumbers: f.flightNumbers,
      cabin: f.cabin,
    },
    back: null,
    totalBrl: f.kind === "cash" ? (f.brl?.amount ?? null) : null,
    totalMiles: f.miles,
    taxesBrl: f.taxesBrl,
    totalDurationMin: f.durationMin,
    program: f.program,
    programName: f.programName,
    availability: f.availability,
    observedAt: f.observedAt,
    recent: f.recent,
    opportunity: f.opportunity,
    offers: [
      {
        key: f.key,
        sourceId: f.sourceId,
        seller: f.seller,
        url: f.deepLink,
        brl: f.brl?.amount ?? null,
        fx: f.brl?.fx ?? null,
        cashAmount: f.cashAmount,
        cashCurrency: f.cashCurrency,
        miles: f.miles,
        taxesBrl: f.taxesBrl,
        observedAt: f.observedAt,
      },
    ],
    alsoFrom: [],
  };
}

/**
 * Integra snapshots reais (milhas e dinheiro) do MonitoringRuntime (PostgreSQL)
 * à resposta da busca consolidada (`/api/voos`), mantendo 100% de fidelidade: nunca mistura mocks,
 * nunca chuta câmbio sem PTAX e combina ida + volta em dois bilhetes quando ambos os trechos existem.
 */
export function mergeMonitoringAwardsIntoSearch(
  response: SearchResponse,
  snapshots: SnapshotRecord[],
  fx: FxRates,
  capabilities: ProviderCapabilities,
  now = new Date(),
): SearchResponse {
  const cashLive = capabilities.economyCashLive || capabilities.premiumCashLive;
  if ((!capabilities.awardLive && !cashLive) || !snapshots.length || !response.legs.length) return response;

  const ida = response.legs[0];
  const volta = response.query.returnDate ? response.legs[1] ?? null : null;
  const validOrigins = new Set(airportsFor(response.query.origin));
  const validDestinations = new Set(airportsFor(response.query.destination));

  const idaMerged = convertSnapshotsForLeg(
    ida,
    snapshots,
    validOrigins,
    validDestinations,
    response.query.departDate,
    response.query.returnDate,
    response.query.cabin,
    fx,
    capabilities,
    now,
  );

  const voltaMerged =
    volta && response.query.returnDate
      ? convertSnapshotsForLeg(
          volta,
          snapshots,
          validDestinations,
          validOrigins,
          response.query.returnDate,
          null,
          response.query.cabin,
          fx,
          capabilities,
          now,
        )
      : null;

  const hasAnyAdded =
    idaMerged.addedOneWayResults.length > 0 ||
    idaMerged.addedDirectTrips.length > 0 ||
    (voltaMerged?.addedOneWayResults.length ?? 0) > 0;
  if (!hasAnyAdded) return response;

  const nextIda: LegResult = { ...ida, results: [...ida.results, ...idaMerged.addedOneWayResults] };
  const nextVolta: LegResult | null = volta
    ? { ...volta, results: [...volta.results, ...(voltaMerged?.addedOneWayResults ?? [])] }
    : null;
  const nextLegs = response.legs.map((leg, idx) => (idx === 0 ? nextIda : idx === 1 && nextVolta ? nextVolta : leg));

  let addedTrips: Trip[];
  if (response.query.returnDate && nextVolta) {
    addedTrips = [
      ...idaMerged.addedDirectTrips,
      ...buildTwoTicketTrips(nextIda.results, nextVolta.results),
    ];
  } else {
    addedTrips = idaMerged.addedOneWayResults.map(oneWayTripFromResult);
  }

  const existingTripIds = new Set(response.trips.map((t) => t.id));
  const nextTrips = mergeSameTrips([
    ...response.trips,
    ...addedTrips.filter((t) => !existingTripIds.has(t.id)),
  ]);

  const cashTripCount = nextTrips.filter((t) => t.kind === "cash").length;
  const latestCashObservedAt = [idaMerged.latestCashObservedAt, voltaMerged?.latestCashObservedAt ?? null]
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1) ?? null;

  const awardProgramTripCounts = new Map<string, number>();
  for (const trip of nextTrips) {
    if (trip.kind !== "award" || !trip.program) continue;
    const modId = PROGRAM_ALIAS_TO_MODALITY[trip.program] ?? trip.program;
    awardProgramTripCounts.set(modId, (awardProgramTripCounts.get(modId) ?? 0) + 1);
  }

  const programUpdatedAt = new Map<string, string>(idaMerged.programUpdatedAt);
  for (const [modId, ts] of voltaMerged?.programUpdatedAt ?? []) {
    const prev = programUpdatedAt.get(modId);
    if (!prev || ts > prev) programUpdatedAt.set(modId, ts);
  }

  const modalities = response.modalities.map((m) => {
    if (m.kind === "cash" && cashTripCount > 0 && m.status !== "com_resultados") {
      return {
        ...m,
        status: "com_resultados" as const,
        detail: `${cashTripCount} ${cashTripCount === 1 ? "tarifa encontrada" : "tarifas encontradas"}`,
        updatedAt: latestCashObservedAt ?? m.updatedAt,
      };
    }
    if (m.kind !== "award") return m;
    const count = awardProgramTripCounts.get(m.id);
    if (!count) return m;
    return {
      ...m,
      status: "com_resultados" as const,
      detail: `${count} ${count === 1 ? "resgate encontrado" : "resgates encontrados"}`,
      updatedAt: programUpdatedAt.get(m.id) ?? m.updatedAt,
    };
  });

  return {
    ...response,
    legs: nextLegs,
    trips: nextTrips,
    modalities,
  };
}
