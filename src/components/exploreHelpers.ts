import type { Cabin, FareItem, Verdict } from "@/core/contracts";
import { benchmarkForProgram } from "@/core/cpm/benchmarks";
import { round2, verdictLabelPtBr } from "@/core/cpm/engine";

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
  { id: "aeroplan", label: "Aeroplan" },
  { id: "avios", label: "Avios" },
] as const;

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
  return [...new Set(matches)];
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
  explanation: string;
}

/**
 * Recalcula CPM, custo efetivo e veredito em tempo real conforme o usuário
 * ajusta o slider de custo do milheiro no drawer lateral (fórmula oficial da skill flight-cpm-engine).
 */
export function simulateCpmForItem(item: FareItem, pointCostBrl: number): SimulatedCpm {
  const cost = round2(Math.max(1, pointCostBrl));
  if (item.kind === "cash") {
    return {
      achievedBrl: null,
      pointCostBrl: cost,
      awardEffectiveCostBrl: null,
      cashReferenceBrl: item.pricing.cashBrl ?? null,
      taxesBrl: null,
      savingsBrl: null,
      savingsPct: null,
      verdict: item.cpm.verdict,
      verdictLabelPtBr: item.cpm.verdictLabelPtBr,
      explanation:
        item.cpm.verdict === "CASH"
          ? "Tarifa paga abaixo do histórico da rota — boa oportunidade em dinheiro."
          : "Tarifa paga próxima ou acima da mediana histórica — vale monitorar no Telegram.",
    };
  }

  const miles = item.pricing.miles ?? 0;
  const taxesBrl = item.pricing.taxesBrl ?? null;
  const cashRef = item.pricing.cashReferenceBrl ?? null;

  if (
    item.warnings.includes("MISSING_OR_STALE_FX_RATE") ||
    item.warnings.includes("STALE_COMPARISON_PAIR") ||
    miles <= 0 ||
    taxesBrl === null ||
    cashRef === null ||
    cashRef <= 0
  ) {
    return {
      achievedBrl: item.cpm.achievedBrl,
      pointCostBrl: cost,
      awardEffectiveCostBrl: taxesBrl !== null && miles > 0 ? round2((miles / 1000) * cost + taxesBrl) : null,
      cashReferenceBrl: cashRef,
      taxesBrl,
      savingsBrl: null,
      savingsPct: null,
      verdict: "HOLD",
      verdictLabelPtBr: verdictLabelPtBr.HOLD,
      explanation: "Comparação inconclusiva (referência em dinheiro ou câmbio PTAX ausente/defasado).",
    };
  }

  const achieved = (cashRef - taxesBrl) / (miles / 1000);
  const taxRatio = taxesBrl / cashRef;
  const awardEffectiveCost = (miles / 1000) * cost + taxesBrl;
  const savings = cashRef - awardEffectiveCost;
  const savingsPct = (savings / cashRef) * 100;

  let verdict: Verdict = "HOLD";
  let explanation = "Zona de empate técnico (±8% do seu custo do milheiro) — avalie validade dos pontos.";

  if (taxRatio >= 0.55 || achieved <= 0) {
    verdict = "CASH";
    explanation = "As taxas de embarque consomem 55% ou mais da tarifa paga — emitir em dinheiro compensa mais.";
  } else if (achieved >= cost * 1.08) {
    verdict = "MILES";
    explanation = `Cada milheiro entrega ${formatBrl(round2(achieved))} frente ao seu custo de ${formatBrl(cost)}.`;
  } else if (achieved <= cost * 0.92) {
    verdict = "CASH";
    explanation = `Seu custo do milheiro (${formatBrl(cost)}) supera o retorno da emissão (${formatBrl(round2(achieved))}).`;
  }

  return {
    achievedBrl: round2(achieved),
    pointCostBrl: cost,
    awardEffectiveCostBrl: round2(awardEffectiveCost),
    cashReferenceBrl: round2(cashRef),
    taxesBrl: round2(taxesBrl),
    savingsBrl: round2(savings),
    savingsPct: round2(savingsPct),
    verdict,
    verdictLabelPtBr: verdictLabelPtBr[verdict],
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
