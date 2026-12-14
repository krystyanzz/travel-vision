import { toDecimalInput } from "./format";
import type { BreakEven } from "@/core/cpm/breakEven";
import { PROGRAMS } from "@/core/miles/programs";
import { estimateSweetSpotCost, SWEET_SPOTS, type SweetSpot } from "@/core/miles/sweetSpots";

// Cenário do Simulador vindo de uma referência (faixa típica) do Explorar, via query string.
// Referência é tabela para planejar, nunca disponibilidade: o texto fica sempre no condicional.

export interface SimulatorScenario {
  /** Tabela de referência reconhecida (pelo `ref` ou, sem ambiguidade, por programa + milhas). */
  reference: SweetSpot | null;
  /** Nome do programa vindo do catálogo (nunca o texto cru da URL). */
  programLabel: string | null;
  miles: number | null;
  taxesBrl: number | null;
  cpmBrl: number | null;
}

const intFormatter = new Intl.NumberFormat("pt-BR");
const monthFormatter = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" });
const round2 = (n: number) => Math.round(n * 100) / 100;
const miles = (n: number) => intFormatter.format(n);

/** "Simular milheiro" de uma faixa típica: abre o Simulador com o cenário preenchido e editável. */
export function simulatorHref(spot: SweetSpot, userCpmCostBrl?: number | null): string {
  const params = new URLSearchParams({
    programa: spot.programId,
    milhas: String(spot.typicalMilesFrom),
    taxas: String(round2(spot.estimatedTaxesBrl)),
    ref: spot.id,
  });
  if (userCpmCostBrl != null && Number.isFinite(userCpmCostBrl) && userCpmCostBrl > 0) {
    params.set("milheiro", String(round2(userCpmCostBrl)));
  }
  return `/simulador?${params.toString()}`;
}

function parseAmount(raw: string | null, p: { min: number; max: number; integer?: boolean }): number | null {
  const s = raw?.trim().replace(",", ".") ?? "";
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (p.integer && !Number.isInteger(n)) return null;
  return n >= p.min && n <= p.max ? round2(n) : null;
}

const ofProgram = (programId: string) => SWEET_SPOTS.filter((s) => s.programId === programId || s.issuer === programId);

function findReference(ref: string | null, programId: string | null, milesValue: number | null): SweetSpot | null {
  const byId = ref ? SWEET_SPOTS.find((s) => s.id === ref) : undefined;
  if (byId) return byId;
  if (!programId || milesValue === null) return null;
  const fits = ofProgram(programId).filter((s) => milesValue >= s.typicalMilesFrom && milesValue <= s.typicalMilesTo);
  return fits.length === 1 ? fits[0] : null;
}

function programLabelFor(programId: string | null, reference: SweetSpot | null): string | null {
  if (reference) return reference.programName;
  if (!programId) return null;
  const names = new Set(ofProgram(programId).map((s) => s.programName));
  if (names.size === 1) return [...names][0];
  return PROGRAMS.find((p) => p.id === programId)?.name ?? null;
}

/** Lê `programa`, `milhas`, `taxas`, `milheiro` e `ref` da URL do Simulador. `null` = sem cenário. */
export function readSimulatorScenario(params: { get(name: string): string | null }): SimulatorScenario | null {
  const milesValue = parseAmount(params.get("milhas"), { min: 1, max: 2_000_000, integer: true });
  const taxesBrl = parseAmount(params.get("taxas"), { min: 0, max: 100_000 });
  const cpmBrl = parseAmount(params.get("milheiro"), { min: 0.01, max: 500 });
  const programId = params.get("programa")?.trim().toLowerCase() || null;
  const reference = findReference(params.get("ref")?.trim() || null, programId, milesValue);
  if (!reference && milesValue === null && taxesBrl === null && cpmBrl === null) return null;
  return { reference, programLabel: programLabelFor(programId, reference), miles: milesValue, taxesBrl, cpmBrl };
}

const SCENARIO_KEYS = ["programa", "milhas", "taxas", "milheiro", "ref"] as const;

/**
 * Só os parâmetros do cenário, em ordem fixa (repetido = 1º valor). Serve de chave do formulário:
 * um utm_ ou outro extra na URL não recomeça os campos que o cliente já digitou.
 */
export function scenarioSearchParams(params: { get(name: string): string | null }): URLSearchParams {
  const out = new URLSearchParams();
  for (const key of SCENARIO_KEYS) {
    const value = params.get(key);
    if (value !== null) out.set(key, value);
  }
  return out;
}

/**
 * Milheiro do cenário: o do cliente, quando veio no link; sem ele, o milheiro de referência do
 * programa (o mesmo que o cartão do Explorar usou). Sem referência, `null` (nada inventado).
 */
export function scenarioCpm(s: SimulatorScenario): { cpmBrl: number; basis: "user" | "benchmark" } | null {
  if (s.cpmBrl !== null) return { cpmBrl: s.cpmBrl, basis: "user" };
  if (s.reference) return { cpmBrl: estimateSweetSpotCost(s.reference, null).cpmBrl, basis: "benchmark" };
  return null;
}

/** "Cenário da referência <programa> · faixa típica <de>–<até> milhas" (sem referência, não inventa faixa). */
export function scenarioTitle(s: SimulatorScenario): string {
  if (s.reference) {
    const { programName, typicalMilesFrom, typicalMilesTo } = s.reference;
    return `Cenário da referência ${programName} · faixa típica ${miles(typicalMilesFrom)}–${miles(typicalMilesTo)} milhas`;
  }
  return s.programLabel ? `Cenário pré-preenchido · ${s.programLabel}` : "Cenário pré-preenchido";
}

/** Mês de revisão da tabela ("2026-11" → "nov/2026"). */
export function reviewedLabel(yearMonth: string): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  const month = match ? Number(match[2]) : 0;
  if (!match || month < 1 || month > 12) return null;
  const name = monthFormatter.format(new Date(Date.UTC(Number(match[1]), month - 1, 1))).replace(/\.$/, "");
  return `${name}/${match[1]}`;
}

export type RangeFit = "all" | "part" | "none";

/** Quanto da faixa típica fica abaixo do ponto de equilíbrio (breakEvenMiles). */
export function rangeFit(range: { from: number; to: number }, be: BreakEven | null): RangeFit | null {
  if (!be) return null;
  if (be.kind === "always") return "all";
  if (be.kind === "never") return "none";
  if (be.miles >= range.to) return "all";
  return be.miles >= range.from ? "part" : "none";
}

export function breakEvenSentence(be: BreakEven): string {
  switch (be.kind) {
    case "ceiling":
      return `Ponto de equilíbrio: com esse preço e o seu milheiro, emitir compensa até ${miles(be.miles)} milhas (mais as taxas).`;
    case "always":
      return "Com milhas sem custo, qualquer resgate compensa enquanto as taxas ficarem abaixo do preço em dinheiro.";
    case "never":
      return "As taxas do resgate já igualam ou passam o preço em dinheiro: com milhas não compensa.";
  }
}

/** A faixa típica diante do equilíbrio, sempre no condicional (é estimativa, não assento disponível). */
export function rangeFitSentence(range: { from: number; to: number }, be: BreakEven | null): string | null {
  const fit = rangeFit(range, be);
  if (!fit || !be || be.kind === "never") return null;
  if (fit === "all") return `Toda a faixa típica (${miles(range.from)}–${miles(range.to)} milhas) compensaria.`;
  if (fit === "part" && be.kind === "ceiling") return `Só o começo da faixa típica compensaria: até ${miles(be.miles)} milhas.`;
  return `A faixa típica começa em ${miles(range.from)} milhas, acima do equilíbrio: pagar em dinheiro tende a valer mais.`;
}

/** Apenas o valor digitado no comparador pode declarar milhas gratuitas. */
export function comparatorCost(entered: string | null, saved: number | null, transfer?: number | null): string {
  if (entered !== null) return entered;
  const inherited = saved ?? transfer;
  return inherited != null && inherited > 0 && Number.isFinite(inherited) ? toDecimalInput(inherited) : "";
}
