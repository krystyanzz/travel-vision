import type { Cabin } from "@/core/contracts";
import { breakEvenMiles, type BreakEven } from "@/core/cpm/breakEven";
import { estimateSweetSpotCost, findSweetSpots, type SweetSpot } from "@/core/miles/sweetSpots";
import { brl, brl2, int, parseDecimalInput } from "./format";

// Ponto de equilíbrio nos cartões em dinheiro da Busca: até quantas milhas um resgate vale mais do que
// pagar este preço, ao lado da faixa típica de referência do trecho. Nunca é disponibilidade: a frase é
// condicional e a hipótese (milheiro usado, taxas estimadas) aparece sempre junto.

/** O que a conta usa de um cartão da busca (`Trip` já tem este formato). */
export interface BreakEvenTrip {
  kind: "cash" | "award";
  totalBrl: number | null;
  out: { origin: string; destination: string; cabin: string | null };
  back: { cabin: string | null } | null;
}

export interface CashBreakEvenNote {
  /** Faixa de referência usada (`SweetSpot.id`). */
  spotId: string;
  kind: BreakEven["kind"];
  /** Frase curta do ponto de equilíbrio. */
  text: string;
  /** Faixa típica e milheiro considerados: sempre exibidos junto da frase. */
  assumption: string;
}

const CABINS: readonly string[] = ["economy", "premium_economy", "business", "first"] satisfies readonly Cabin[];
const asCabin = (value: string | null): Cabin | null => (value !== null && CABINS.includes(value) ? (value as Cabin) : null);

/** Milheiro digitado pelo cliente ("20", "18,50"). Vazio, zero ou inválido → null: vale a referência do programa. */
export function parseUserCpm(raw: string): number | null {
  const value = parseDecimalInput(raw);
  return value !== null && value > 0 ? value : null;
}

/** Faixa de referência para exatamente este trecho e cabine, saindo de um dos aeroportos da tabela. */
function referenceFor(origin: string, destination: string, cabin: Cabin): SweetSpot | null {
  const direct = findSweetSpots({ origins: [origin], destinations: [destination], cabin })
    .filter((match) => match.originMatch === "direct")
    .map((match) => match.spot);
  // quem acumula no Brasil chega mais fácil aos programas que recebem pontos de bancos daqui
  return direct.find((spot) => spot.transferPartnersBr.length > 0) ?? direct[0] ?? null;
}

/**
 * Frase do ponto de equilíbrio para um cartão em dinheiro, ou null quando não há faixa de referência para
 * o mesmo trecho, sentido e cabine. Usa o milheiro do cliente quando informado; senão, o de referência do programa.
 */
export function cashBreakEvenNote(trip: BreakEvenTrip, userCpmBrl: number | null): CashBreakEvenNote | null {
  if (trip.kind !== "cash" || trip.totalBrl === null) return null;
  const cabin = asCabin(trip.out.cabin);
  // compara só a mesma cabine: na ida e volta, as duas pernas precisam ser da cabine da tabela
  if (!cabin || (trip.back !== null && trip.back.cabin !== trip.out.cabin)) return null;
  const spot = referenceFor(trip.out.origin, trip.out.destination, cabin);
  if (!spot) return null;

  const roundTrip = trip.back !== null;
  const legs = roundTrip ? 2 : 1; // a faixa típica é por trecho só de ida: ida e volta soma dois trechos
  const taxesBrl = spot.estimatedTaxesBrl * legs;
  const { cpmBrl, basis } = estimateSweetSpotCost(spot, userCpmBrl);
  const result = breakEvenMiles({ cashBrl: trip.totalBrl, taxesBrl, cpmBrl });
  if (!result) return null;

  const range = roundTrip
    ? `${int(spot.typicalMilesFrom * legs)} a ${int(spot.typicalMilesTo * legs)} milhas na ida e volta (dois trechos)`
    : `${int(spot.typicalMilesFrom)} a ${int(spot.typicalMilesTo)} milhas por trecho`;
  const reference = `Faixa típica no ${spot.programName}: ${range} — referência, não é assento disponível.`;
  const base = { spotId: spot.id, kind: result.kind };

  if (result.kind === "never") {
    const which = roundTrip ? "da ida e volta com milhas" : "de um resgate";
    return { ...base, text: `Aqui pagar em dinheiro sai melhor: só as taxas estimadas ${which} (${brl(taxesBrl)}) já passam este preço.`, assumption: reference };
  }
  if (result.kind === "always") {
    return { ...base, text: `Com milhas sem custo para você, qualquer resgate compensa: as taxas estimadas (${brl(taxesBrl)}) ficam abaixo deste preço.`, assumption: reference };
  }
  const milheiro =
    basis === "user"
      ? `Calculado com o seu milheiro de ${brl2(cpmBrl)}.`
      : `Calculado com o milheiro de referência do programa, ${brl2(cpmBrl)}; informe o seu nos filtros.`;
  const what = roundTrip ? "a ida e volta" : "o resgate";
  return {
    ...base,
    text: `Vale usar milhas se ${what} sair por até ${int(result.miles)} milhas + ${brl(taxesBrl)} de taxas estimadas.`,
    assumption: `${reference} ${milheiro}`,
  };
}
