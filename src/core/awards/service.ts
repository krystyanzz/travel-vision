import {
  AWARD_EVIDENCE_RANK,
  type AwardEvidence,
  type AwardOfferV2,
  type AwardSearchQuery,
  type AwardSearchResponse,
  type NormalizedAwardFare,
  type ProviderCapabilities,
} from "../contracts";
import { benchmarkForProgram } from "../cpm/benchmarks";
import { round2 } from "../cpm/engine";
import type { MonitoringRepository, SnapshotRecord } from "../db/repository";
import { estimateAwardCharts } from "./charts";
import { listCommunityAggregates, type CommunityReportsStore } from "./community";
import { awardRegionForIata, greatCircleMiles, primaryAirportForPlace, resolvePlaceAirports } from "./geo";
import {
  canonicalProgramId,
  computeTransferPathsForMiles,
  DYNAMIC_PROGRAMS_BR,
  getAwardProgramMeta,
} from "./graph";

function defaultProgramUrl(programId: string): string {
  return getAwardProgramMeta(programId)?.officialUrl ?? "https://travel-vision.vercel.app/explorar";
}

function mapSnapshotEvidence(fare: NormalizedAwardFare, expiresAt: string): AwardEvidence {
  if (fare.availability === "confirmed") {
    return {
      level: "confirmed",
      providerId: fare.providerId,
      observedAt: fare.observedAt,
      expiresAt,
      seatsAvailable: fare.seatsAvailable ?? null,
      seatGuaranteed: false,
      labelPtBr: "Resgate disponível na última consulta · confirmar no site",
    };
  }
  return {
    level: "cached",
    providerId: fare.providerId,
    observedAt: fare.observedAt,
    expiresAt,
    seatsAvailable: fare.seatsAvailable ?? null,
    seatGuaranteed: false,
    labelPtBr: "Visto recentemente em fonte licenciada · confirmar no site",
  };
}

function snapshotToAwardOfferV2(
  record: SnapshotRecord,
  cashBaselineBrl: number | null,
  bankFilter?: string,
): AwardOfferV2 | null {
  if (record.fare.kind !== "award") return null;
  const fare = record.fare;
  const program = canonicalProgramId(fare.program);
  const meta = getAwardProgramMeta(program);
  const transferPaths = computeTransferPathsForMiles(program, fare.miles, bankFilter);
  if (bankFilter && transferPaths.length === 0) return null;

  const benchmarkBrl = benchmarkForProgram(program);
  const estimatedMilesCostBrl = round2((fare.miles / 1000) * benchmarkBrl);
  const taxesBrl = record.scoring.pricing.taxesBrl ?? null;
  const effectiveCash = record.scoring.pricing.cashBrl ?? cashBaselineBrl;
  const impliedCpmBrl =
    record.scoring.cpm.achievedBrl ??
    (effectiveCash !== null && taxesBrl !== null && effectiveCash > taxesBrl
      ? round2((effectiveCash - taxesBrl) / (fare.miles / 1000))
      : null);

  const warnings = [...record.scoring.warnings];
  if (taxesBrl === null && !warnings.includes("MISSING_AWARD_TAXES")) {
    warnings.push("MISSING_AWARD_TAXES");
  }

  return {
    id: `obs:${record.id}`,
    origin: fare.origin,
    destination: fare.destination,
    departDate: fare.departDate,
    cabin: fare.cabin,
    program,
    programName: meta?.name ?? fare.program,
    pricingModel: meta?.pricingModel ?? "dynamic",
    miles: fare.miles,
    milesRange: null,
    taxesBrl,
    operatingCarriers: fare.operatingCarriers,
    stops: fare.stops ?? null,
    evidence: mapSnapshotEvidence(fare, record.expiresAt),
    transferPaths,
    cpmReference: {
      benchmarkBrl,
      estimatedMilesCostBrl,
      cashBaselineBrl: effectiveCash,
      impliedCpmBrl,
      verdict: record.scoring.cpm.achievedBrl !== null ? record.scoring.cpm.verdict : null,
    },
    deepLink: fare.deepLink ?? defaultProgramUrl(program),
    warnings,
  };
}

export interface SearchAwardsV2Options {
  repo?: Pick<MonitoringRepository, "listSnapshots">;
  communityStore?: CommunityReportsStore;
  capabilities: ProviderCapabilities;
  now?: Date;
}

export async function searchAwardsV2(
  query: AwardSearchQuery,
  { repo, communityStore, capabilities, now = new Date() }: SearchAwardsV2Options,
): Promise<AwardSearchResponse> {
  const today = now.toISOString().slice(0, 10);
  const resolvedOrigins = resolvePlaceAirports(query.origin);
  const resolvedDestinations = resolvePlaceAirports(query.destination);
  const primaryOrigin = primaryAirportForPlace(query.origin);
  const primaryDestination = primaryAirportForPlace(query.destination);
  const distanceMiles = greatCircleMiles(primaryOrigin, primaryDestination);
  const originRegion = awardRegionForIata(primaryOrigin);
  const destinationRegion = awardRegionForIata(primaryDestination);
  const normalizedPrograms = query.programs?.map(canonicalProgramId);

  let observedRecords: SnapshotRecord[] = [];
  let cashBaselineBrl: number | null = null;
  const cashBySlot = new Map<string, number>();

  if (repo) {
    const baseFilter = {
      origins: resolvedOrigins,
      destinations: resolvedDestinations,
      cabin: query.cabin,
      departFrom: query.departDate ?? today,
      ...(query.departDate ? { departTo: query.departDate } : {}),
      synthetic: false,
      today,
      limit: 50,
    };

    const [awardSnapshots, cashSnapshots] = await Promise.all([
      capabilities.awardLive
        ? repo.listSnapshots({
            ...baseFilter,
            mode: "award",
            ...(normalizedPrograms?.length ? { programs: normalizedPrograms } : {}),
          })
        : Promise.resolve([]),
      repo.listSnapshots({
        ...baseFilter,
        mode: "cash",
      }),
    ]);

    observedRecords = awardSnapshots.filter((record) => record.fare.kind === "award" && !record.fare.isSynthetic);
    const cashAmounts: number[] = [];
    for (const record of cashSnapshots) {
      if (record.fare.kind !== "cash" || record.fare.isSynthetic || record.fare.cabin !== query.cabin) continue;
      const amount = record.scoring.pricing.cashBrl;
      if (typeof amount !== "number" || amount <= 0) continue;
      cashAmounts.push(amount);
      const slot = `${record.fare.origin}|${record.fare.destination}|${record.fare.departDate}|${record.fare.cabin}`;
      const prev = cashBySlot.get(slot);
      if (prev === undefined || amount < prev) cashBySlot.set(slot, round2(amount));
    }
    if (cashAmounts.length > 0) {
      cashBaselineBrl = round2(Math.min(...cashAmounts));
    }
  }

  const liveItems: AwardOfferV2[] = [];
  const observedPrograms = new Set<string>();
  for (const record of observedRecords) {
    const mapped = snapshotToAwardOfferV2(record, cashBaselineBrl, query.bank);
    if (!mapped) continue;
    if (normalizedPrograms?.length && !normalizedPrograms.includes(mapped.program)) continue;
    liveItems.push(mapped);
    observedPrograms.add(mapped.program);
  }

  const estimateItems: AwardOfferV2[] = [];
  if (query.includeEstimates && distanceMiles !== null && primaryOrigin !== primaryDestination) {
    const charts = estimateAwardCharts({
      distanceMiles,
      originRegion,
      destinationRegion,
      cabin: query.cabin,
      programs: normalizedPrograms,
    });

    for (const chart of charts) {
      const transferPaths = computeTransferPathsForMiles(chart.program, chart.miles, query.bank);
      if (query.bank && transferPaths.length === 0) continue;

      const meta = getAwardProgramMeta(chart.program);
      const benchmarkBrl = benchmarkForProgram(chart.program);
      const estimatedMilesCostBrl = round2((chart.miles / 1000) * benchmarkBrl);

      estimateItems.push({
        id: `chart:${chart.program}:${primaryOrigin}:${primaryDestination}:${query.cabin}:${chart.ruleVersion}`,
        origin: primaryOrigin,
        destination: primaryDestination,
        departDate: query.departDate ?? null,
        cabin: query.cabin,
        program: chart.program,
        programName: meta?.name ?? chart.program,
        pricingModel: chart.pricingModel,
        miles: chart.miles,
        milesRange: chart.milesRange,
        taxesBrl: null,
        operatingCarriers: chart.operatingCarriers,
        stops: null,
        evidence: {
          level: "chart_estimate",
          ruleVersion: chart.ruleVersion,
          chartModel: chart.chartModel,
          distanceMiles,
          sourceUrl: chart.sourceUrl,
          checkedAt: chart.checkedAt,
          seatGuaranteed: false,
          labelPtBr: "Faixa estimada por tabela · sem assento garantido",
        },
        transferPaths,
        cpmReference: {
          benchmarkBrl,
          estimatedMilesCostBrl,
          cashBaselineBrl,
          // Sem taxas conhecidas na estimativa de tabela, não inflar CPM dividindo cash bruto por milhas.
          impliedCpmBrl: null,
          verdict: null,
        },
        deepLink: chart.deepLink,
        warnings: ["CHART_ESTIMATE_ONLY", "TAXES_NOT_INCLUDED_IN_CHART_ESTIMATE"],
      });
    }
  }

  const communityItems: AwardOfferV2[] = [];
  if (communityStore) {
    const pairs: Array<[string, string]> = [];
    for (const o of resolvedOrigins) {
      for (const d of resolvedDestinations) {
        if (o !== d) pairs.push([o, d]);
      }
    }
    const results = await Promise.all(
      pairs.slice(0, 12).map(([origin, destination]) =>
        listCommunityAggregates(
          { origin, destination, cabin: query.cabin, departDate: query.departDate },
          {
            store: communityStore,
            now,
            options: {
              bankFilter: query.bank,
              cashBaselineBrl: (slot) =>
                cashBySlot.get(`${slot.origin}|${slot.destination}|${slot.departDate}|${slot.cabin}`) ?? null,
            },
          },
        ).catch(() => ({ activeReportCount: 0, items: [] })),
      ),
    );
    for (const res of results) {
      for (const item of res.items) {
        if (normalizedPrograms?.length && !normalizedPrograms.includes(item.program)) continue;
        communityItems.push(item);
      }
    }
  }

  const items = [...liveItems, ...communityItems, ...estimateItems].sort((a, b) => {
    const rankDiff = AWARD_EVIDENCE_RANK[b.evidence.level] - AWARD_EVIDENCE_RANK[a.evidence.level];
    if (rankDiff !== 0) return rankDiff;
    return a.miles - b.miles || a.program.localeCompare(b.program);
  });

  const dynamicProgramsUncovered = DYNAMIC_PROGRAMS_BR.filter(
    (program) => !observedPrograms.has(program) && (!normalizedPrograms?.length || normalizedPrograms.includes(program)),
  );

  const disclaimerPtBr =
    liveItems.length > 0
      ? "Ofertas marcadas como 'confirmed' ou 'cached' vieram de fonte licenciada com horário de observação. Relatos 'community_report' e estimativas 'chart_estimate' não garantem assento."
      : communityItems.length > 0
        ? "Exibindo relatos voluntários da comunidade ('community_report') e estimativas por tabela oficial ('chart_estimate'). Nenhum assento é garantido: confirme sempre no programa antes de transferir pontos."
        : "Nenhuma fonte ao vivo de milhas conectada para esta rota agora. Exibindo apenas estimativas auditadas por tabela oficial (sem assento garantido). Programas dinâmicos brasileiros (Smiles, LATAM Pass, Azul) não recebem estimativa pontual sem observação real.";

  return {
    version: "v2",
    query: {
      origin: primaryOrigin,
      destination: primaryDestination,
      resolvedOrigins,
      resolvedDestinations,
      distanceMiles,
      originRegion,
      destinationRegion,
      departDate: query.departDate ?? null,
      cabin: query.cabin,
      bank: query.bank ?? null,
      includeEstimates: query.includeEstimates,
    },
    coverage: {
      mode: capabilities.mode,
      liveAwardProvider: capabilities.activeAwardProvider,
      liveObservationsCount: liveItems.length,
      chartEstimatesCount: estimateItems.length,
      dynamicProgramsUncovered: [...dynamicProgramsUncovered],
      cashBaselineBrl,
      disclaimerPtBr,
    },
    items,
    generatedAt: now.toISOString(),
  };
}
