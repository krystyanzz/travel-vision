import { SWEET_SPOTS } from "@/core/miles/sweetSpots";
import type { Cabin, DealScoreResult, FareItem, Verdict } from "@/core/contracts";
import { benchmarkForProgram } from "@/core/cpm/benchmarks";
import { round2, verdictLabelPtBr } from "@/core/cpm/engine";
import { scoreCpm, totalScore } from "@/core/cpm/score";
import { airportSummary } from "./airportSummary";

const brlFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 2,
});

const brlCompactFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});

const integerFormatter = new Intl.NumberFormat("pt-BR");

const shortDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "short",
  timeZone: "UTC",
});

export const MAX_MULTI_IATA = 20;

export const CABIN_LABELS: Record<Cabin, string> = {
  economy: "Econômica",
  premium_economy: "Premium Eco",
  business: "Executiva",
  first: "Primeira",
};

export const PROGRAM_OPTIONS = [
  { id: "smiles", label: "Smiles" },
  { id: "latam_pass", label: "LATAM Pass" },
  { id: "azul_fidelidade", label: "Azul Fidelidade" },
  { id: "avios", label: "Avios (Iberia/Qatar)" },
  { id: "tap", label: "TAP Miles&Go" },
  { id: "aeroplan", label: "Aeroplan" },
  { id: "flyingblue", label: "Flying Blue" },
  { id: "aadvantage", label: "AAdvantage" },
  { id: "united", label: "United MileagePlus" },
  { id: "lifemiles", label: "LifeMiles" },
  { id: "virginatlantic", label: "Virgin Atlantic" },
  { id: "qantas", label: "Qantas" },
] as const;

export interface AwardEquivalent {
  /** Milheiro usado no cálculo (R$ por 1.000 milhas). */
  cpmBrl: number;
  basis: "user" | "benchmark";
  /** Custo efetivo oficial (milhas × milheiro + taxas); `null` se taxas ou câmbio não estiverem confirmados. */
  totalBrl: number | null;
  taxesKnown: boolean;
  /** Economia oficial retornada pelo motor de CPM (`null` quando comparação é inconclusiva/suspensa). */
  savingsBrl: number | null;
}

/** Custo equivalente e economia oficiais de um resgate no milheiro aplicado, sem estimar taxas ausentes como zero. */
export function awardEquivalent(item: FareItem, userCpmCostBrl: number | null): AwardEquivalent | null {
  const miles = item.pricing.miles;
  if (item.kind !== "award" || miles == null || miles <= 0) return null;
  const user = userCpmCostBrl != null && userCpmCostBrl > 0;
  const cpmBrl = user ? userCpmCostBrl : (item.cpm?.referenceCostBrl ?? benchmarkForProgram(item.program ?? ""));
  const warnings = item.warnings ?? [];
  const hasBlockingWarning =
    warnings.includes("MISSING_OR_STALE_FX_RATE") || warnings.includes("STALE_COMPARISON_PAIR");

  // Quando usa o mesmo custo de referência já avaliado pelo motor no servidor, usa os números oficiais diretamente.
  const sameAsServer =
    item.cpm != null &&
    Math.abs((item.cpm.referenceCostBrl ?? benchmarkForProgram(item.program ?? "")) - cpmBrl) < 0.005;

  if (sameAsServer) {
    const taxesKnown = item.pricing.taxesBrl != null && !warnings.includes("MISSING_OR_STALE_FX_RATE");
    return {
      cpmBrl: round2(cpmBrl),
      basis: user ? "user" : "benchmark",
      totalBrl: taxesKnown ? item.cpm.awardEffectiveCostBrl : null,
      taxesKnown,
      savingsBrl: taxesKnown && !hasBlockingWarning ? item.cpm.savingsBrl : null,
    };
  }

  const simulated = simulateCpmForItem(
    {
      ...item,
      warnings,
      dealScore: item.dealScore ?? {
        total: 0,
        tier: "COMMON",
        labelPtBr: "Preço comum",
        breakdown: { cpm: 0, history: 0, availability: 0, quality: 0 },
      },
      cpm: item.cpm ?? {
        achievedBrl: null,
        referenceCostBrl: cpmBrl,
        awardEffectiveCostBrl: null,
        savingsBrl: null,
        savingsPct: null,
        verdict: "HOLD",
        verdictLabelPtBr: "AGUARDAR",
      },
    },
    cpmBrl,
  );
  const taxesKnown = simulated.taxesBrl !== null && !warnings.includes("MISSING_OR_STALE_FX_RATE");
  return {
    cpmBrl: round2(cpmBrl),
    basis: user ? "user" : "benchmark",
    totalBrl: taxesKnown ? simulated.awardEffectiveCostBrl : null,
    taxesKnown,
    savingsBrl: taxesKnown && !hasBlockingWarning ? simulated.savingsBrl : null,
  };
}

export const QUICK_ORIGINS = ["VIX", "GRU", "GIG"] as const;
export const QUICK_DESTINATIONS = ["LIS", "MIA", "MAD", "GRU"] as const;

export function formatBrl(value: number | null | undefined, compact = false): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return (compact ? brlCompactFormatter : brlFormatter).format(value);
}

export function formatMiles(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${integerFormatter.format(value)} milhas`;
}

export function formatShortDate(civilDate: string): string {
  const parsed = Date.parse(`${civilDate}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return civilDate;
  return shortDateFormatter.format(new Date(parsed)).replace(".", "");
}

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return "—";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return hours > 0 ? `${hours}h${String(mins).padStart(2, "0")}` : `${mins} min`;
}

export function formatCacheAge(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "sem registro";
  if (seconds < 15) return "agora mesmo";
  if (seconds < 60) return `há ${Math.floor(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remMin = minutes % 60;
  return remMin > 0 ? `há ${hours} h ${remMin} min` : `há ${hours} h`;
}

export function parseIataInput(raw: string): string[] {
  const matches = raw.toUpperCase().match(/[A-Z]{3}/g) ?? [];
  return [...new Set(matches)].slice(0, MAX_MULTI_IATA);
}

export function defaultPointCostForItem(item: FareItem): number {
  if (item.cpm.referenceCostBrl != null && item.cpm.referenceCostBrl > 0) {
    return item.cpm.referenceCostBrl;
  }
  return item.program ? benchmarkForProgram(item.program) : 25;
}

export interface SimulatedCpm {
  achievedBrl: number | null;
  pointCostBrl: number;
  awardEffectiveCostBrl: number | null;
  cashReferenceBrl: number | null;
  taxesBrl: number | null;
  savingsBrl: number | null;
  savingsPct: number | null;
  verdict: Verdict;
  verdictLabelPtBr: "VALE MILHAS" | "VALE DINHEIRO" | "AGUARDAR";
  dealScore: DealScoreResult;
  explanation: string;
}

/**
 * Recalcula CPM, custo efetivo, veredito e Deal Score em tempo real usando o mesmo
 * algoritmo determinístico de src/core/cpm (scoreCpm + totalScore).
 */
export function simulateCpmForItem(item: FareItem, pointCostBrl: number): SimulatedCpm {
  const cost = Math.max(0.01, pointCostBrl);
  if (item.kind === "cash") {
    return {
      achievedBrl: null,
      pointCostBrl: round2(cost),
      awardEffectiveCostBrl: null,
      cashReferenceBrl: item.pricing.cashBrl ?? null,
      taxesBrl: null,
      savingsBrl: null,
      savingsPct: null,
      verdict: item.cpm.verdict,
      verdictLabelPtBr: item.cpm.verdictLabelPtBr,
      dealScore: item.dealScore,
      explanation:
        item.cpm.verdict === "CASH"
          ? "Tarifa paga abaixo do histórico da rota — boa oportunidade em dinheiro."
          : "Tarifa paga próxima ou acima da mediana histórica — vale monitorar no Telegram.",
    };
  }

  const miles = item.pricing.miles ?? 0;
  const taxesRaw =
    item.pricing.taxesOriginal && item.pricing.taxesOriginal.currency !== "BRL" && item.pricing.fxRateUsed
      ? item.pricing.taxesOriginal.amount * item.pricing.fxRateUsed
      : (item.pricing.taxesBrl ?? null);
  const cashRef = item.pricing.cashReferenceBrl ?? null;

  if (
    item.warnings.includes("MISSING_OR_STALE_FX_RATE") ||
    item.warnings.includes("STALE_COMPARISON_PAIR") ||
    miles <= 0 ||
    taxesRaw === null ||
    cashRef === null ||
    cashRef <= 0
  ) {
    return {
      achievedBrl: item.cpm.achievedBrl,
      pointCostBrl: round2(cost),
      awardEffectiveCostBrl: taxesRaw !== null && miles > 0 ? round2((miles / 1000) * cost + taxesRaw) : null,
      cashReferenceBrl: cashRef,
      taxesBrl: taxesRaw !== null ? round2(taxesRaw) : null,
      savingsBrl: null,
      savingsPct: null,
      verdict: "HOLD",
      verdictLabelPtBr: verdictLabelPtBr.HOLD,
      dealScore: totalScore({ ...item.dealScore.breakdown, cpm: 0 }, 65),
      explanation: "Comparação inconclusiva (referência em dinheiro ou câmbio PTAX ausente/defasado).",
    };
  }

  const achieved = (cashRef - taxesRaw) / (miles / 1000);
  const taxRatio = taxesRaw / cashRef;
  const awardEffectiveCost = (miles / 1000) * cost + taxesRaw;
  const savings = cashRef - awardEffectiveCost;
  const savingsPct = (savings / cashRef) * 100;

  let verdict: Verdict = "HOLD";
  let explanation = "Zona de empate técnico (±8% do seu custo do milheiro) — avalie validade dos pontos.";

  if (taxRatio >= 0.55 || achieved <= 0) {
    verdict = "CASH";
    explanation = "As taxas de embarque consomem 55% ou mais da tarifa paga — emitir em dinheiro compensa mais.";
  } else if (achieved >= cost * 1.08) {
    verdict = "MILES";
    explanation = `Cada milheiro entrega ${formatBrl(round2(achieved))} frente ao seu custo de ${formatBrl(round2(cost))}.`;
  } else if (achieved <= cost * 0.92) {
    verdict = "CASH";
    explanation = `Seu custo do milheiro (${formatBrl(round2(cost))}) supera o retorno da emissão (${formatBrl(round2(achieved))}).`;
  }

  const recalculatedScore = totalScore({
    ...item.dealScore.breakdown,
    cpm: scoreCpm(achieved / cost),
  });

  return {
    achievedBrl: round2(achieved),
    pointCostBrl: round2(cost),
    awardEffectiveCostBrl: round2(awardEffectiveCost),
    cashReferenceBrl: round2(cashRef),
    taxesBrl: round2(taxesRaw),
    savingsBrl: round2(savings),
    savingsPct: round2(savingsPct),
    verdict,
    verdictLabelPtBr: verdictLabelPtBr[verdict],
    dealScore: recalculatedScore,
    explanation,
  };
}

export function verdictTone(verdict: Verdict): "miles" | "cash" | "hold" {
  if (verdict === "MILES") return "miles";
  if (verdict === "CASH") return "cash";
  return "hold";
}

export function scoreTone(score: number): "rare" | "great" | "good" | "common" {
  if (score >= 85) return "rare";
  if (score >= 70) return "great";
  if (score >= 50) return "good";
  return "common";
}

const countries = new Intl.DisplayNames(["pt-BR"], { type: "region" });

export function groupOffersByDestination(items: FareItem[]) {
  const buckets = new Map<string, FareItem[]>();
  for (const item of items) {
    const bucket = buckets.get(item.destination);
    if (bucket) bucket.push(item);
    else buckets.set(item.destination, [item]);
  }
  return Array.from(buckets, ([destination, offers]) => {
    const awards = offers.filter(item => item.kind === "award" && item.pricing.miles != null)
      .sort((a, b) => a.pricing.miles! - b.pricing.miles!);
    const programs = new Map<string, FareItem>();
    for (const item of awards) {
      const program = item.program ?? item.programName ?? "";
      if (!programs.has(program)) programs.set(program, item);
    }
    const bestAward = awards.at(0);
    const bestCash = offers.filter(item => item.kind === "cash" && item.pricing.cashBrl != null)
      .sort((a, b) => a.pricing.cashBrl! - b.pricing.cashBrl!).at(0);
    const bestItem = bestAward ?? bestCash ?? offers[0];
    const place = airportSummary(destination);
    const origin = bestItem.origin;
    const references = SWEET_SPOTS.filter(s => s.corridor.origins.includes(origin) && s.corridor.destinations.includes(destination));
    // Compara sempre a mesma cabine por padrão; Executiva/Primeira para uma tarifa econômica vira ação separada.
    const sameCabinRef = references.find(s => s.cabin === bestItem.cabin);
    const premiumSweetSpot = bestItem.cabin === "economy"
      ? references.find(s => s.cabin === "business" || s.cabin === "first")
      : undefined;
    return { destination, city: place?.city || destination, country: place?.country ? countries.of(place.country) : undefined,
      lat: place?.lat, lon: place?.lon, origin, bestAward, bestCash, bestItem, byProgram: Array.from(programs.values()),
      hasDirect: bestItem.stops === 0, datesCount: new Set(offers.map(item => item.departDate)).size,
      referenceSweetSpot: sameCabinRef, premiumSweetSpot };
  });
}

export type DestinationGroup = ReturnType<typeof groupOffersByDestination>[number];

/** Conta filtros ativos dentro do painel mobile de Filtros (exclui origem, exibida separadamente no topo). */
export function countExploreSheetFilters(filters: {
  origins: readonly string[];
  destinations: readonly string[];
  cabin: string;
  mode: string;
  programs: readonly string[];
  directOnly: boolean;
  minSeats?: number | null;
  maxMiles?: number | null;
  userCpmCostBrl?: number | null;
}): number {
  return (
    (filters.destinations.length > 0 ? 1 : 0) +
    (filters.cabin ? 1 : 0) +
    (filters.mode !== "both" ? 1 : 0) +
    (filters.programs.length > 0 ? 1 : 0) +
    (filters.directOnly ? 1 : 0) +
    (filters.minSeats != null ? 1 : 0) +
    (filters.maxMiles != null ? 1 : 0) +
    (filters.userCpmCostBrl != null ? 1 : 0)
  );
}
