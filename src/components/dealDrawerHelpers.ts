// Números e frases do painel de detalhe da oferta em /explorar. Puro: sem React, sem relógio, sem rede.
// - Tarifa em dinheiro (sem milhas reais): ponto de equilíbrio via breakEvenMiles, com a faixa típica da rota
//   (tabela de referência, nunca disponibilidade) e as hipóteses sempre explícitas.
// - Alerta: o mesmo rascunho que vai para a API gera o resumo mostrado antes de salvar.

import type { Cabin, FareItem, ParsedAlertDraft, Verdict } from "@/core/contracts";
import { breakEvenMiles } from "@/core/cpm/breakEven";
import { verdictLabelPtBr } from "@/core/cpm/engine";
import { estimateSweetSpotCost, SWEET_SPOTS, type SweetSpot } from "@/core/miles/sweetSpots";
import { CABIN_LABELS, defaultPointCostForItem } from "./exploreHelpers";

const brlWhole = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const brlCents = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const integer = new Intl.NumberFormat("pt-BR");
const dayMonth = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", timeZone: "UTC" });
const dayMonthYear = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric", timeZone: "UTC" });

const DAY_MS = 86_400_000;

/** R$ sem centavos quando o valor é inteiro (R$ 25, R$ 1.890) e com centavos quando não é (R$ 17,50). */
function formatBrlPlain(value: number): string {
  const cents = Math.round(value * 100);
  return cents % 100 === 0 ? brlWhole.format(cents / 100) : brlCents.format(cents / 100);
}

function formatMilesPlain(value: number): string {
  return `${integer.format(value)} milhas`;
}

function civilNoon(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

function addCivilDays(date: string, days: number): string {
  return new Date(civilNoon(date).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Data civil (YYYY-MM-DD) no fuso de quem usa o site; o relógio fica com quem chama. */
export function toLocalCivilDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

// ---------------------------------------------------------------------------
// Faixa típica da rota (tabela de referência)
// ---------------------------------------------------------------------------

export interface RouteReference {
  spot: SweetSpot;
  /** `false` quando a rota só tem referência de outra cabine; a UI precisa dizer qual. */
  sameCabin: boolean;
}

/**
 * Faixa típica da rota, preferindo a mesma cabine. As faixas são de trecho só de ida por pessoa,
 * então uma tarifa de ida e volta não tem referência comparável.
 */
export function findRouteReference(
  fare: Pick<FareItem, "origin" | "destination" | "cabin" | "returnDate">,
  catalog: readonly SweetSpot[] = SWEET_SPOTS,
): RouteReference | null {
  if (fare.returnDate) return null;
  const onRoute = catalog.filter(
    spot => spot.corridor.origins.includes(fare.origin) && spot.corridor.destinations.includes(fare.destination),
  );
  const sameCabin = onRoute.find(spot => spot.cabin === fare.cabin);
  if (sameCabin) return { spot: sameCabin, sameCabin: true };
  return onRoute[0] ? { spot: onRoute[0], sameCabin: false } : null;
}

/**
 * Milheiro inicial do painel. Tarifa em dinheiro com faixa da mesma cabine usa o milheiro de referência
 * do programa da faixa (o mesmo da busca e do assistente), para a mesma tarifa não mostrar tetos diferentes.
 */
export function defaultDrawerPointCost(item: FareItem, catalog: readonly SweetSpot[] = SWEET_SPOTS): number {
  if (item.kind !== "award") {
    const ref = findRouteReference(item, catalog);
    if (ref?.sameCabin) return estimateSweetSpotCost(ref.spot, null).cpmBrl;
  }
  return defaultPointCostForItem(item);
}

// ---------------------------------------------------------------------------
// Ponto de equilíbrio de uma tarifa em dinheiro
// ---------------------------------------------------------------------------

export interface BreakEvenReference {
  sameCabin: boolean;
  title: string;
  /** Programa, cabine, faixa de milhas e taxas estimadas da tabela. */
  range: string;
  /** Posição do teto dentro da faixa típica; só existe para a mesma cabine e um teto em milhas. */
  fit: string | null;
  caveat: string;
  sourceUrl: string;
}

export interface BreakEvenView {
  kind: "ceiling" | "always" | "never" | "unavailable";
  /** Destaque curto (ex.: "75.600 milhas"); `null` quando não há cálculo. */
  headline: string | null;
  sentence: string;
  /** Hipótese sobre as taxas quando ela muda o teto. */
  taxNote: string | null;
  ceilingMiles: number | null;
  /** Preço em reais usado na conta (confirmado); `null` sem cálculo. */
  cashBrl: number | null;
  /** Taxas usadas na conta: estimativa da referência ou zero sem referência; `null` sem cálculo. */
  taxesBrl: number | null;
  reference: BreakEvenReference | null;
}

function cabinName(cabin: Cabin): string {
  return CABIN_LABELS[cabin];
}

function describeReference(reference: RouteReference, ceilingMiles: number | null): BreakEvenReference {
  const { spot, sameCabin } = reference;
  const reviewed = monthYear.format(civilNoon(`${spot.lastReviewed}-15`));
  let fit: string | null = null;
  if (sameCabin && ceilingMiles != null) {
    if (ceilingMiles > spot.typicalMilesTo) {
      fit = "Toda a faixa típica fica abaixo desse limite: um resgate nessa faixa compensaria.";
    } else if (ceilingMiles > spot.typicalMilesFrom) {
      fit = "Só a parte mais baixa da faixa típica fica abaixo desse limite.";
    } else {
      fit = "Nem o piso da faixa típica fica abaixo desse limite: com esse milheiro, pagar em dinheiro tende a sair melhor.";
    }
  }
  return {
    sameCabin,
    title: sameCabin ? "Faixa típica nesta rota" : `Faixa típica da cabine ${cabinName(spot.cabin)} nesta rota`,
    range:
      `${spot.programName} · ${cabinName(spot.cabin)}: ${integer.format(spot.typicalMilesFrom)} a ` +
      `${formatMilesPlain(spot.typicalMilesTo)} + ~${formatBrlPlain(spot.estimatedTaxesBrl)} de taxas (só ida, por pessoa).`,
    fit,
    caveat:
      (sameCabin ? "" : "Outra cabine: não compare direto com esta tarifa. ") +
      `Estimativa de tabela revisada em ${reviewed}. Não garante assento.`,
    sourceUrl: spot.officialSourceUrl,
  };
}

/** Preço em reais que pode entrar na conta: sem câmbio confirmado não há comparação honesta. */
function confirmedCashBrl(fare: Pick<FareItem, "pricing" | "warnings">): number | null {
  if (fare.warnings.includes("MISSING_OR_STALE_FX_RATE")) return null;
  const cash = fare.pricing.cashBrl;
  return cash != null && Number.isFinite(cash) && cash > 0 ? cash : null;
}

/**
 * Até quantas milhas um resgate desta mesma viagem (cabine, sentido e passageiros) compensaria frente à tarifa
 * em dinheiro, no milheiro escolhido. Simulação: nunca afirma que existe assento em milhas.
 */
export function buildBreakEvenView(
  fare: Pick<FareItem, "origin" | "destination" | "cabin" | "returnDate" | "pricing" | "warnings">,
  cpmBrl: number,
  catalog: readonly SweetSpot[] = SWEET_SPOTS,
): BreakEvenView {
  const cashBrl = confirmedCashBrl(fare);
  const reference = findRouteReference(fare, catalog);
  // Só desconta taxas de referência quando a tabela é da MESMA cabine (nunca mistura taxas de Executiva em tarifa Econômica).
  const sameCabinRef = reference?.sameCabin ? reference : null;
  const taxesBrl = sameCabinRef ? sameCabinRef.spot.estimatedTaxesBrl : 0;
  const result = cashBrl == null ? null : breakEvenMiles({ cashBrl, taxesBrl, cpmBrl });
  if (cashBrl == null || result == null) {
    return {
      kind: "unavailable",
      headline: null,
      sentence: "Sem preço confirmado em reais para esta tarifa, ainda não dá para calcular o ponto de equilíbrio.",
      taxNote: null,
      ceilingMiles: null,
      cashBrl: null,
      taxesBrl: null,
      reference: reference ? describeReference(reference, null) : null,
    };
  }

  const cash = formatBrlPlain(cashBrl);
  const taxes = formatBrlPlain(taxesBrl);
  const assumption = sameCabinRef ? `, considerando ~${taxes} de taxas estimadas` : "";

  if (result.kind === "never") {
    return {
      kind: "never",
      headline: "Não compensa em milhas",
      sentence:
        `Esta tarifa de ${cash} não passa das taxas estimadas de um resgate nesta rota ` +
        `(~${taxes}): em milhas não compensa, seja qual for o milheiro.`,
      taxNote: null,
      ceilingMiles: null,
      cashBrl,
      taxesBrl,
      reference: reference ? describeReference(reference, null) : null,
    };
  }

  if (result.kind === "always") {
    return {
      kind: "always",
      headline: "Qualquer resgate",
      sentence:
        `Com milheiro a ${formatBrlPlain(0)} (milhas sem custo para você), qualquer resgate compensa esta tarifa de ${cash}` +
        (sameCabinRef ? `${assumption}.` : `, desde que as taxas fiquem abaixo de ${cash}.`),
      taxNote: null,
      ceilingMiles: null,
      cashBrl,
      taxesBrl,
      reference: reference ? describeReference(reference, null) : null,
    };
  }

  const ceiling = formatMilesPlain(result.miles);
  const milesPer100Brl = formatMilesPlain(Math.round(100_000 / cpmBrl));
  return {
    kind: "ceiling",
    headline: ceiling,
    sentence:
      `Com milheiro a ${formatBrlPlain(cpmBrl)}, esta tarifa de ${cash} vale em milhas se o resgate sair por menos de ` +
      `${ceiling} + taxas${assumption}.`,
    taxNote: sameCabinRef
      ? `Se as taxas reais forem outras, cada R$ 100 de diferença muda esse limite em ${milesPer100Brl}.`
      : reference
        ? `Sem estimativa de taxas para a cabine ${cabinName(fare.cabin)} nesta rota, a conta considera taxa zero: cada R$ 100 de taxas no resgate reduz esse limite em ${milesPer100Brl}.`
        : `Sem estimativa de taxas para esta rota, a conta considera taxa zero: cada R$ 100 de taxas no resgate reduz esse limite em ${milesPer100Brl}.`,
    ceilingMiles: result.miles,
    cashBrl,
    taxesBrl,
    reference: reference ? describeReference(reference, result.miles) : null,
  };
}

// ---------------------------------------------------------------------------
// Alerta: rascunho (payload) e resumo legível do mesmo objeto
// ---------------------------------------------------------------------------

/** O alerta acompanha a data da oferta e os 14 dias seguintes (as duas pontas entram). */
export const ALERT_WINDOW_EXTRA_DAYS = 14;
export const ALERT_COOLDOWN_SECONDS = 86_400;

export interface AlertDraftSource {
  item: Pick<FareItem, "origin" | "destination" | "departDate" | "cabin" | "kind" | "program" | "programName" | "stops" | "pricing">;
  verdict: Verdict;
  /** Deal Score atual da oferta (0..100). */
  dealScore: number;
  /** Milheiro escolhido no painel (R$ por 1.000 milhas). */
  pointCostBrl: number;
}

/** Rascunho enviado à API. `null` quando a janela inteira já passou (`today` é a data civil local). */
export function buildExploreAlertDraft(source: AlertDraftSource, today: string): ParsedAlertDraft | null {
  const { item } = source;
  const departTo = addCivilDays(item.departDate, ALERT_WINDOW_EXTRA_DAYS);
  if (departTo < today) return null;
  return {
    name: `${item.origin} → ${item.destination} (${cabinName(item.cabin)}${item.programName ? ` · ${item.programName}` : ""})`,
    originIatas: [item.origin],
    destinationIatas: [item.destination],
    departFrom: item.departDate < today ? today : item.departDate,
    departTo,
    cabins: [item.cabin],
    mode: item.kind === "award" ? "award" : "cash",
    programs: item.program ? [item.program] : [],
    maxCashBrl: item.kind === "cash" && item.pricing.cashBrl ? Math.ceil(item.pricing.cashBrl) : null,
    maxMiles: item.kind === "award" && item.pricing.miles ? item.pricing.miles : null,
    minCpmBrl: null,
    userCpmCostBrl: item.kind === "award" ? source.pointCostBrl : null,
    minDealScore: Math.max(70, Math.min(90, source.dealScore - 5)),
    verdictFilter: source.verdict === "HOLD" ? [] : [source.verdict],
    directOnly: item.stops === 0,
    minSeats: 1,
    cooldownSeconds: ALERT_COOLDOWN_SECONDS,
    isActive: true,
  };
}

export interface AlertPreviewRow {
  label: string;
  value: string;
  hint?: string;
}

export interface AlertPreview {
  rows: AlertPreviewRow[];
  warnings: string[];
}

export interface AlertPreviewContext {
  programName?: string;
  currentDealScore: number;
  offerDepartDate: string;
}

function formatInclusiveRange(from: string, to: string): string {
  if (from === to) return dayMonthYear.format(civilNoon(from));
  const start = from.slice(0, 4) === to.slice(0, 4) ? dayMonth : dayMonthYear;
  return `${start.format(civilNoon(from))} a ${dayMonthYear.format(civilNoon(to))}`;
}

function inclusiveDays(from: string, to: string): number {
  return Math.round((civilNoon(to).getTime() - civilNoon(from).getTime()) / DAY_MS) + 1;
}

function formatInterval(seconds: number): string {
  return seconds % 3600 === 0 ? `${seconds / 3600} h` : `${Math.round(seconds / 60)} min`;
}

/** Resumo do que exatamente será salvo: cada linha sai de um campo do próprio rascunho. */
export function describeAlertDraft(draft: ParsedAlertDraft, context: AlertPreviewContext): AlertPreview {
  const days = inclusiveDays(draft.departFrom, draft.departTo);
  const rows: AlertPreviewRow[] = [
    { label: "Rota", value: `${draft.originIatas.join(", ")} → ${draft.destinationIatas.join(", ")}` },
    {
      label: "Datas de embarque",
      value: formatInclusiveRange(draft.departFrom, draft.departTo),
      hint: days === 1 ? "Só este dia." : `${days} dias, incluindo o primeiro e o último.`,
    },
    { label: "Cabine", value: draft.cabins.map(cabinName).join(", ") },
  ];

  const programs = context.programName ?? draft.programs.join(", ");
  rows.push({
    label: "Tipo de tarifa",
    value:
      draft.mode === "cash"
        ? "Em dinheiro"
        : draft.mode === "award"
          ? `Em milhas${programs ? ` · ${programs}` : ""}`
          : "Em dinheiro ou em milhas",
  });

  const ceiling =
    draft.maxCashBrl != null
      ? `Até ${formatBrlPlain(draft.maxCashBrl)}`
      : draft.maxMiles != null
        ? `Até ${formatMilesPlain(draft.maxMiles)}`
        : null;
  rows.push(
    ceiling
      ? { label: "Preço máximo", value: ceiling, hint: "Avisa quando o preço for igual ou menor." }
      : { label: "Preço máximo", value: "Sem limite" },
  );

  if (draft.userCpmCostBrl != null) {
    rows.push({
      label: "Seu milheiro",
      value: `${formatBrlPlain(draft.userCpmCostBrl)} por 1.000 milhas`,
      hint: "Usado para recalcular o veredito de cada resgate.",
    });
  }

  rows.push(
    { label: "Deal Score mínimo", value: `${draft.minDealScore} de 100`, hint: `Esta oferta tem ${context.currentDealScore}.` },
    {
      label: "Veredito",
      value: draft.verdictFilter.length
        ? `Só ${draft.verdictFilter.map(verdict => verdictLabelPtBr[verdict]).join(" ou ")}`
        : "Qualquer veredito",
    },
    { label: "Escalas", value: draft.directOnly ? "Só voos diretos" : "Diretos ou com conexão" },
    {
      label: "Intervalo de envio",
      value: `${formatInterval(draft.cooldownSeconds)} entre avisos da mesma data`,
      hint: "Antes disso, só avisa de novo se o preço cair 10% ou o Deal Score subir 10 pontos.",
    },
  );

  const warnings: string[] = [];
  if (context.currentDealScore < draft.minDealScore) {
    warnings.push(
      `Atenção: uma oferta igual a esta não dispararia aviso, porque o Deal Score dela (${context.currentDealScore}) ` +
        `fica abaixo do mínimo (${draft.minDealScore}).`,
    );
  }
  if (context.offerDepartDate < draft.departFrom) {
    warnings.push("Atenção: a data desta oferta já passou, então o alerta vale a partir de hoje.");
  }
  return { rows, warnings };
}

// ---------------------------------------------------------------------------
// Mensagens depois de confirmar (nunca repassam texto técnico da API)
// ---------------------------------------------------------------------------

/** Falha ao salvar a regra: diz o que aconteceu com a regra e o próximo passo. */
export function alertSaveErrorMessage(failure: { status: number; message?: string }): string {
  const { status } = failure;
  if (status === 0) {
    return (
      "A conexão caiu antes da confirmação, então não dá para saber se a regra foi salva. " +
      "Se tentar de novo e ela aparecer repetida em /alertas no Telegram, exclua a cópia."
    );
  }
  if (status === 401 || status === 403) {
    return "A regra não foi salva. Tente de novo em instantes ou conecte o Telegram pelo botão do topo.";
  }
  if (status === 400 && /alertas ativos/i.test(failure.message ?? "")) {
    return "A regra não foi salva: você chegou ao limite de alertas ativos. Pause ou exclua um com /alertas no Telegram e tente de novo.";
  }
  if (status === 429) return "A regra não foi salva: foram muitas tentativas seguidas. Aguarde um minuto e tente de novo.";
  if (status >= 500) return "A regra não foi salva: os alertas estão fora do ar agora. Tente de novo em alguns minutos.";
  return "A regra não foi salva. Confira o resumo e tente de novo.";
}

/** Falha ao gerar o link de vínculo: a regra já existe, então só o link deve ser refeito. */
export function telegramLinkErrorMessage(failure: { status: number; message?: string }): string {
  if (failure.status === 0) {
    return "Sem conexão para gerar o link do Telegram. A regra continua salva: quando a conexão voltar, gere só o link de novo, sem criar outra regra.";
  }
  return "Não deu para gerar o link do Telegram agora. A regra continua salva: gere só o link de novo, sem criar outra regra.";
}
