import { SALES_WINDOW_MESSAGE, salesEnd } from "../search/query";
import { benchmarkForProgram } from "../cpm/benchmarks";
import { breakEvenMiles } from "../cpm/breakEven";
import type { MonitoringRepository } from "../db/repository";
import { monitoringRuntime } from "../db/runtime";
import { addDays as flexAddDays, computeWindows } from "../flex/engine";
import { loadFlexData } from "../flex/load";
import { findSweetSpots, type SweetSpot, type SweetSpotMatch } from "../miles/sweetSpots";
import { airlineName, partnersOf, programsForAirlines } from "../partners/partners";
import { malha, partnersForRoute, weeklyByAirline } from "../partners/lookup";
import { toBrl, type FxRate } from "../robots/compare";
import { exploreAnywhere, exploreDuration } from "../robots/robots/serpapiExplore";
import type { Store } from "../robots/store";
import { airportsFor, type Trip } from "../search/flights";
import { searchWithMonitoringAwards } from "../search/withMonitoringAwards";
import { getCommunityReportsStore, type CommunityReportsStore } from "../awards/community";
import { primaryAirportForPlace } from "../awards/geo";
import { assumptions, nextQuestion, summary } from "./describe";
import {
  defaultCashOnDemand,
  findAwardOptions,
  legacyCollectAllowed,
  MAIN_HUB,
  needsMainHub,
  OFFLINE_AWARD_CAPABILITIES,
  onDemandCashReference,
  type AssistantAwardOption,
  type AssistantAwardSource,
  type AwardOptionsResult,
  type CashReference,
  type MonthFareFetcher,
} from "./monitoringBridge";
import type { Parsed } from "./parse";

export type { AssistantAwardOption } from "./monitoringBridge";

// Resposta do assistente: roda o motor certo para o que foi entendido e monta a frase
// e os cartões. Todo número vem do motor (banco alimentado pelos robôs); sem dado, diz isso.

export interface ReplyCard {
  title: string;
  subtitle: string;
  price: string | null;
  note?: string;
  href?: string;
  badge?: string;
}

export interface AssistantReply {
  parsed: Parsed;
  summary: string;
  text: string;
  question: { text: string; options?: { code: string; label: string }[] } | null;
  assumptions: string | null;
  cards: ReplyCard[];
  link: { label: string; href: string } | null;
  /** Faixa de referência em milhas da rota, para mostrar UMA vez na resposta (null sem referência ou quando já abre o texto). */
  milesRef: string | null;
  /** Coleta a fazer em segundo plano; depois o cliente pede a resposta de novo com `parsed`. */
  refresh: { url: string; method: "GET" | "POST" } | null;
  suggestions: string[];
  /**
   * Programas da Award API v2 para a rota (até 4, por menos milhas), quando o cliente pediu milhas. O total já
   * vem multiplicado por 2 na ida e volta; `viaHub` marca as faixas que saem do hub de São Paulo.
   */
  awardOptions?: AssistantAwardOption[];
  /** Onde ver a rota com calma (Explorar), junto da tabela de milhas. */
  awardLink?: { label: string; href: string } | null;
}

const brl = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(n);
const intFmt = new Intl.NumberFormat("pt-BR");
const CABIN_PT: Record<string, string> = { economy: "Econômica", premium_economy: "Premium", business: "Executiva", first: "Primeira" };
/** "na executiva": a cabine pedida no meio da frase (econômica é o padrão e não aparece). */
const CABIN_IN: Record<string, string> = { premium_economy: "na premium", business: "na executiva", first: "na primeira classe" };
/** Programas que o entendimento escreve de um jeito e a tabela de faixas típicas de outro. */
const SPOT_PROGRAM: Record<string, string> = { latampass: "latam_pass", azul: "azul_fidelidade" };

export interface MilesRef {
  /** Linha à parte, mostrada uma vez na resposta. */
  line: string;
  /** Frase que abre a resposta quando o cliente pediu milhas. */
  lead: string;
  /** A faixa típica escolhida, base do ponto de equilíbrio. */
  spot: SweetSpot;
  /** A faixa vale a partir da própria origem (sem voo extra até outra cidade). */
  fromOrigin: boolean;
  /** Origem pedida para a referência (cidade ou aeroporto); o dinheiro só é comparado saindo dela. */
  origin: string | null;
}

/** Referência honesta de faixa em milhas para a rota (sempre rotulada como referência, nunca disponibilidade ao vivo). */
export function milesRefForRoute(origin: string | null, destination: string, cabin: Parsed["cabin"], program: string | null, legs: 1 | 2 = 1): MilesRef | null {
  // cidade com vários aeroportos (SAO, RIO, PAR…) casa com as faixas dos seus aeroportos, como na busca de voos
  const filters = { origins: origin ? airportsFor(origin) : [], destinations: airportsFor(destination), ...(cabin ? { cabin } : {}) };
  const economy = (list: SweetSpotMatch[]) => list.find((m) => m.spot.cabin === "economy");
  // o programa que o cliente citou vem primeiro, na cabine pedida (sem cabine, a econômica, a mesma da lista de
  // programas abaixo); sem faixa dele nessa cabine, vale a melhor faixa da rota, com o nome do programa à vista
  const citedList = program ? findSweetSpots({ ...filters, programs: [SPOT_PROGRAM[program] ?? program] }) : [];
  const cited = cabin ? citedList[0] : economy(citedList);
  // sem cabine pedida vale a econômica: nunca trocar por uma faixa de executiva que o cliente não pediu
  const routeList = findSweetSpots(filters);
  const chosen = cited ?? (cabin ? routeList[0] : economy(routeList));
  if (!chosen) return null;
  const s = chosen.spot;
  const cab = cabin || s.cabin !== "economy" ? ` (${(CABIN_PT[s.cabin] ?? s.cabin).toLowerCase()})` : "";
  const range = `${intFmt.format(s.typicalMilesFrom)} a ${intFmt.format(s.typicalMilesTo)} milhas por trecho`;
  const total = legs === 2 ? `${intFmt.format(s.typicalMilesFrom * 2)} a ${intFmt.format(s.typicalMilesTo * 2)} milhas na ida e volta (2 trechos)` : null;
  return {
    line: `Em milhas${cab}: ${range}${total ? ` (${total})` : ""} · ${s.programName} (faixa típica, assento não confirmado).`,
    lead: `Em milhas${cab}, a referência é de ${range} pelo programa ${s.programName}${total ? `, ou ${total}` : ""} (faixa típica, sem assento confirmado).`,
    spot: s,
    fromOrigin: chosen.originMatch === "direct",
    origin,
  };
}

/** O preço em dinheiro que a resposta mostra, para comparar com a faixa em milhas. */
export interface CashPrice {
  brl: number;
  /** Cabine da tarifa; null quando não dá para saber. */
  cabin: string | null;
  roundTrip: boolean;
  /** Aeroporto de saída da tarifa (para só comparar com milhas que saem do mesmo lugar). */
  origin?: string;
}

const cpmBrl = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);
/** Arredonda para baixo: é um teto, então "abaixo de ~26 mil" nunca promete mais do que a conta dá. */
const milesApprox = (n: number) =>
  n >= 10_000 ? `${intFmt.format(Math.floor(n / 1000))} mil` : n >= 1_000 ? `${(Math.floor(n / 100) / 10).toLocaleString("pt-BR")} mil` : intFmt.format(n);

/** Mesmo lugar: mesmo aeroporto principal ou um aeroporto da cidade do outro (GRU × SAO, nunca REC × GRU). */
const samePlace = (a: string, b: string) =>
  primaryAirportForPlace(a) === primaryAirportForPlace(b) || airportsFor(a).includes(b) || airportsFor(b).includes(a);
/** O preço em dinheiro sai da origem da referência e de um aeroporto onde a faixa de milhas vale. */
const cashLeavesFrom = (cashOrigin: string | undefined, refOrigin: string | null, airports: string[]) =>
  !!cashOrigin && !!refOrigin && samePlace(cashOrigin, refOrigin) && airportsFor(cashOrigin).some((a) => airports.includes(a));

/**
 * Uma frase de ponto de equilíbrio com as hipóteses à vista: o milheiro de referência do programa da faixa típica
 * e as taxas estimadas dela. Só compara o comparável (mesma cabine, mesma origem da faixa e do preço); senão, null.
 */
export function breakEvenSentence(ref: MilesRef, cash: CashPrice): string | null {
  const s = ref.spot;
  if (!ref.fromOrigin || cash.cabin !== s.cabin) return null;
  if (!cashLeavesFrom(cash.origin, ref.origin, s.corridor.origins)) return null;
  const legs = cash.roundTrip ? 2 : 1;
  const cpm = benchmarkForProgram(s.issuer ?? s.programId);
  const be = breakEvenMiles({ cashBrl: cash.brl, taxesBrl: s.estimatedTaxesBrl * legs, cpmBrl: cpm });
  const perLeg = legs > 1 ? " por trecho" : "";
  if (be?.kind === "ceiling") {
    return `Com o milheiro de referência da ${s.programName} (${cpmBrl(cpm)}) e ~${brl(s.estimatedTaxesBrl)} de taxas${perLeg}, ${legs > 1 ? "resgatar a ida e volta" : "o resgate"} só compensa abaixo de ~${milesApprox(Math.floor(be.miles / legs))} milhas por trecho.`;
  }
  if (be?.kind === "never") return `Pela referência da ${s.programName}, só as taxas do resgate (~${brl(s.estimatedTaxesBrl)}${perLeg}) já chegam ao preço em dinheiro: o resgate não compensa.`;
  return null; // "always" só com milheiro zero, o que a referência de programa nunca é
}

const HUB_LABEL = "São Paulo (GRU)";

/** Abre a resposta com a melhor opção da Award API v2: cabine, só ida × ida e volta e hub à vista. */
function awardLead(awards: AwardOptionsResult): string {
  const best = awards.options[0];
  const cab = (CABIN_PT[awards.cabin] ?? awards.cabin).toLowerCase();
  const miles =
    best.legs === 2
      ? `${intFmt.format(best.milesTotal)} milhas na ida e volta (2 trechos de ${intFmt.format(best.milesOneWay)})`
      : `${intFmt.format(best.milesOneWay)} milhas só ida`;
  const via = best.viaHub ? `, via hub ${HUB_LABEL}` : "";
  const more = awards.options.length > 1 ? ` Comparei ${awards.options.length} programas abaixo.` : "";
  return `Em milhas (${cab}), o menor resgate que encontrei é de ${miles} pela ${best.programName}${via} — ${best.evidenceLabel.charAt(0).toLowerCase()}${best.evidenceLabel.slice(1)}.${more}`;
}

/**
 * Ponto de equilíbrio com a melhor opção da Award API v2: só quando cabine e aeroporto de saída batem com o preço
 * em dinheiro. Taxas da tabela não são conhecidas, então a conta diz que é antes das taxas.
 */
export function awardBreakEvenSentence(option: AssistantAwardOption, cash: CashPrice): string | null {
  if (cash.cabin !== option.cabin || !cash.origin) return null;
  if (!samePlace(cash.origin, option.origin)) return null;
  const legs = cash.roundTrip ? 2 : 1;
  if (legs !== option.legs) return null;
  const cpm = benchmarkForProgram(option.program);
  const taxes = option.taxesBrl ?? 0;
  const be = breakEvenMiles({ cashBrl: cash.brl, taxesBrl: taxes * legs, cpmBrl: cpm });
  if (be?.kind !== "ceiling") return null;
  const ceiling = Math.floor(be.miles / legs);
  // faixa min..max: só "fica abaixo" quando a faixa inteira cabe no teto; cortando a faixa, só parte dela compensa
  const min = option.milesRangeOneWay?.min ?? option.milesOneWay;
  const max = option.milesRangeOneWay?.max ?? option.milesOneWay;
  const what0 = option.milesRangeOneWay ? "a faixa" : "o resgate encontrado";
  const verdict =
    max <= ceiling
      ? `${what0} fica abaixo disso: tende a valer usar milhas`
      : min <= ceiling
        ? `parte da faixa fica abaixo do ponto de equilíbrio (${intFmt.format(min)} a ${intFmt.format(max)} milhas por trecho): só compensa se o resgate sair perto de ${intFmt.format(min)}`
        : `${what0} passa disso: tende a valer pagar em dinheiro`;
  const what = legs > 1 ? "resgatar a ida e volta" : "o resgate";
  const taxNote = option.taxesBrl == null ? " (antes das taxas do resgate)" : "";
  return `Com o milheiro de referência de ${cpmBrl(cpm)} da ${option.programName}, ${what} só compensa abaixo de ~${milesApprox(ceiling)} milhas por trecho${taxNote}; ${verdict}.`;
}

/** Quem pediu milhas lê as milhas primeiro; nos demais casos a referência vira uma linha à parte, uma vez só. */
function withMiles(r: AssistantReply, p: Parsed, ref: MilesRef | null, cashSentence: string, cash: CashPrice | null = null, awards: AwardOptionsResult | null = null) {
  // o ponto de equilíbrio entra na mesma linha da referência (ou no texto, para quem pediu milhas): uma frase só
  const breakEven = ref && cash ? breakEvenSentence(ref, cash) : null;
  if (!p.prefersMiles) {
    r.text = cashSentence;
    r.milesRef = ref ? [ref.line, breakEven].filter(Boolean).join(" ") : null;
    return;
  }
  const bestAward = awards?.options[0] ?? null;
  // a conta com a Award API só entra quando é ela que abre a resposta (nunca mistura programas)
  const awardBreakEven = !ref && bestAward && cash ? awardBreakEvenSentence(bestAward, cash) : null;
  const lead = ref
    ? `${ref.lead} Em dinheiro, `
    : bestAward
      ? `${awardLead(awards!)} Em dinheiro, `
      : "Ainda não tenho referência em milhas para esta rota. Em dinheiro, ";
  const tail = breakEven ?? awardBreakEven;
  r.text = lead + cashSentence.charAt(0).toLowerCase() + cashSentence.slice(1) + (tail ? ` ${tail}` : "");
  r.milesRef = null;
}

/** "em março", "entre mar/2027 e mai/2027" ou "entre sex, 1/03 e ter, 31/03". */
function periodLabel(p: Parsed): string {
  const MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const m = (ym: string) => MONTHS_PT[Number(ym.slice(5, 7)) - 1];
  if (p.period) return p.period.fromMonth === p.period.toMonth ? `em ${m(p.period.fromMonth)}` : `entre ${m(p.period.fromMonth)} e ${m(p.period.toMonth)}`;
  if (p.dateWindow) return `entre ${dayLabel(p.dateWindow.from)} e ${dayLabel(p.dateWindow.to)}`;
  return "no período";
}

/**
 * Frase do preço consultado agora na Travelpayouts (da própria origem ou do hub de São Paulo). Ida e volta pedida
 * sem volta que feche a duração: diz a duração pedida e que o valor é só da ida. Teto pedido e passado: avisa.
 */
function onDemandSentence(ref: CashReference, originLabel: string | undefined, destLabel: string | undefined, stay: string | null, maxBrl: number | null = null): string {
  const from = city(originLabel);
  const to = city(destLabel);
  const by = ref.carrier ? `, ${carriers(ref.carrier)}` : "";
  const fare = ref.roundTrip
    ? `${stay ? `para ficar ${stay} em ${to}, ` : ""}a melhor janela é ${dayLabel(ref.outDate)} → ${dayLabel(ref.backDate!)}: ${brl(ref.totalBrl)} ida e volta${by}`
    : ref.returnMissing
      ? `não achei volta que feche ${stay ? `os ${stay} em ${to}` : "a ida e volta"}; só a ida: o dia mais barato é ${dayLabel(ref.outDate)}, a partir de ${brl(ref.totalBrl)} (valor só do trecho de ida${stay ? `, sem a volta dos ${stay}` : ""})${by}`
      : `o dia mais barato é ${dayLabel(ref.outDate)}: a partir de ${brl(ref.totalBrl)} só ida${by}`;
  const overCap = maxBrl != null && ref.totalBrl > maxBrl ? ` Atenção: fica acima do teto de ${brl(maxBrl)} que você pediu.` : "";
  if (ref.viaHub) {
    return `Ainda não tenho preço real saindo de ${from}. Como referência, saindo de ${HUB_LABEL} (consultei agora a Travelpayouts) ${fare}; o trecho ${from} → São Paulo fica à parte.${overCap}`;
  }
  return `Consultei agora a Travelpayouts: de ${from} a ${to}, ${fare}.${overCap}`;
}

/** Cartão da tarifa consultada agora, com a busca já filtrada na saída real (origem ou hub). */
function onDemandCard(ref: CashReference, destination: string, stay: string | null): ReplyCard {
  const back = ref.roundTrip && ref.backDate ? `&volta=${ref.backDate}` : "";
  return {
    title: ref.roundTrip && ref.backDate ? `${dayLabel(ref.outDate)} → ${dayLabel(ref.backDate)}` : dayLabel(ref.outDate),
    subtitle: [ref.roundTrip ? `ida e volta${stay ? ` · ${stay}` : ""}` : ref.returnMissing ? `só o trecho de ida${stay ? ` (pedido: ${stay})` : ""}` : "só ida", ref.viaHub ? `saindo de ${HUB_LABEL}` : null, ref.carrier ? carriers(ref.carrier) : null]
      .filter(Boolean)
      .join(" · "),
    price: brl(ref.totalBrl),
    note: "Travelpayouts · consultado agora",
    href: `/busca?de=${ref.origin}&para=${destination}&ida=${ref.outDate}${back}`,
  };
}

/** Próximas perguntas para quem pediu milhas: outra cabine, saída pelo hub, outro tipo de viagem. */
function milesSuggestions(p: Parsed, awards: AwardOptionsResult | null, roundTrip: boolean): string[] {
  const out: string[] = [];
  out.push(!p.cabin || p.cabin === "economy" ? "e na executiva?" : "e na econômica?");
  const o = p.origin?.code ?? "";
  if (awards?.viaHub || (o && p.destination && needsMainHub(o, p.destination.code))) out.push(`e saindo de ${MAIN_HUB}?`);
  out.push(roundTrip ? "e só ida?" : "ida e volta por 7 dias");
  if (roundTrip && p.duration && p.duration.max < 14) out.push("e por 2 semanas?");
  return out.slice(0, 4);
}
const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dayLabel = (d: string) => `${WD[new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${Number(d.slice(8))}/${d.slice(5, 7)}`;
const dur = (min: number | null) => (min ? `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, "0") : ""}` : null);
const stops = (n: number | null) => (n === 0 ? "direto" : n != null ? `${n} escala${n > 1 ? "s" : ""}` : null);
const carriers = (code: string | null) => (!code ? "Companhia não informada" : code.toLowerCase() === "multi" ? "Várias companhias" : code.split("/").map(airlineName).join(" e "));
const city = (label: string | undefined) => (label ?? "").replace(/\s*\([A-Z]{3}\)$/, "");
const monthsOf = (from: string, to: string) => {
  const out: string[] = [];
  let m = from.slice(0, 7);
  while (m <= to.slice(0, 7) && out.length < 13) {
    out.push(m);
    const [y, mo] = m.split("-").map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }
  return out;
};
const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
/**
 * Meses da janela para atualizar em segundo plano (o calendário aceita até 3 por vez). Quando a janela pega
 * 4 meses (ex.: 27/11 a 27/02), fica de fora a ponta com menos dias dentro dela, não sempre a última.
 */
const refreshMonths = (from: string, to: string) => {
  const months = monthsOf(from, to);
  if (months.length === 4 && daysInMonth(months[0]) - Number(from.slice(8)) + 1 < Number(to.slice(8))) months.shift();
  return months.slice(0, 3);
};
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Sugestões de ida para quem só disse a volta: duas e uma semana antes dela, nunca um dia que já passou. */
const departuresBefore = (back: string, today: string) =>
  [14, 7].map((n) => addDays(back, -n)).filter((day) => day >= today).map((day) => `dia ${Number(day.slice(8))}/${day.slice(5, 7)}`);

/**
 * Menor preço só de ida por dia, de `from` a `to`, só com as tarifas que atendem ao pedido: voo direto e a cabine
 * pedida (cabine desconhecida passa, como na busca de voos). Mesma base do calendário: preço real em dinheiro,
 * convertido para reais pelo câmbio mais recente; sem câmbio, a tarifa fica de fora em vez de ganhar um valor chutado.
 */
function dayPricesFor(store: Store, o: string, d: string, from: string, to: string, want: Pick<Parsed, "directOnly" | "cabin">): Record<string, number> {
  const rows = airportsFor(o).flatMap((a) => airportsFor(d).flatMap((b) => store.faresForRoute(a, b, from, to)));
  const fx: FxRate[] = [...new Set(rows.map((r) => String(r.cash_currency ?? "").toUpperCase()).filter((c) => c && c !== "BRL"))].flatMap((c) => {
    const x = store.latestFx(c);
    return x ? [{ currency: c, sell: x.sell as number, quotedAt: x.quoted_at as string, sourceId: x.source_id as string }] : [];
  });
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (r.kind !== "cash" || r.return_date || r.cash_amount == null || !r.cash_currency) continue;
    if (want.directOnly && r.stops !== 0) continue;
    if (want.cabin && r.cabin && r.cabin !== want.cabin) continue;
    const value = toBrl(r.cash_amount as number, r.cash_currency as string, fx)?.brl;
    const day = r.depart_date as string;
    if (value != null && (out[day] === undefined || value < out[day])) out[day] = value;
  }
  return out;
}

const EXAMPLES = [
  "quanto fica pra Lisboa dia 10/12?",
  "mês mais barato pra Madri em 2027",
  "2 semanas em Paris no 1º semestre",
  "para onde é mais barato ir em março?",
];

function base(p: Parsed): AssistantReply {
  return { parsed: p, summary: summary(p), text: "", question: nextQuestion(p), assumptions: assumptions(p), cards: [], link: null, milesRef: null, refresh: null, suggestions: [] };
}

function tripCard(t: Trip, origin: string, destination: string): ReplyCard {
  const leg = (l: Trip["out"]) => [carriers(l.carrier), stops(l.stops), dur(l.durationMin)].filter(Boolean).join(" · ");
  const ida = t.out.departAt ? `${dayLabel(t.out.date)} ${t.out.departAt.slice(11, 16)}` : dayLabel(t.out.date);
  const params = new URLSearchParams({ de: origin, para: destination, ida: t.out.date });
  if (t.back) params.set("volta", t.back.date);
  if (t.out.cabin && (!t.back || t.out.cabin === t.back.cabin)) params.set("cabine", t.out.cabin);
  const href = "/busca?" + params;
  return {
    title: t.back ? `${ida} → ${dayLabel(t.back.date)}` : ida,
    subtitle: t.back ? `Ida: ${leg(t.out)} · Volta: ${leg(t.back)}` : leg(t.out),
    price: t.kind === "cash" ? (t.totalBrl != null ? brl(t.totalBrl) : null) : t.totalMiles != null ? `${t.totalMiles.toLocaleString("pt-BR")} milhas` : null,
    note: t.ticket === "dois_bilhetes" ? "2 bilhetes só de ida" : t.ticket === "ida_e_volta" ? "bilhete único" : undefined,
    href,
    badge: t.kind === "award" ? (t.programName ?? "milhas") : undefined,
  };
}

export interface AssistantMonitoringSource {
  repo: MonitoringRepository;
  synthetic?: boolean;
}

/** Fonte da Award API v2: a injetada (testes, rota), senão o runtime real; sem runtime, só as tabelas oficiais. */
async function resolveAwardSource(injected?: AssistantAwardSource): Promise<AssistantAwardSource> {
  if (injected) return injected;
  try {
    const runtime = await monitoringRuntime();
    if (runtime.synthetic) return { capabilities: OFFLINE_AWARD_CAPABILITIES };
    let communityStore: CommunityReportsStore | undefined;
    try {
      communityStore = getCommunityReportsStore();
    } catch {
      communityStore = undefined;
    }
    return { capabilities: runtime.capabilities, repo: runtime.repo, communityStore };
  } catch {
    return { capabilities: OFFLINE_AWARD_CAPABILITIES };
  }
}

async function resolveMonitoring(injected?: AssistantMonitoringSource): Promise<{ repo: MonitoringRepository; synthetic: boolean } | null> {
  if (injected) return { repo: injected.repo, synthetic: Boolean(injected.synthetic) };
  try {
    const runtime = await monitoringRuntime();
    if (!runtime.capabilities.economyCashLive && !runtime.capabilities.premiumCashLive && !runtime.capabilities.awardLive) {
      return null;
    }
    return { repo: runtime.repo, synthetic: runtime.synthetic };
  } catch {
    return null;
  }
}

export async function buildReply(
  store: Store,
  p: Parsed,
  opts: {
    rawText?: string;
    canRefresh?: boolean;
    now?: () => Date;
    monitoring?: AssistantMonitoringSource;
    /** Fonte da Award API v2 (padrão: runtime real ou só tabelas oficiais). */
    awards?: AssistantAwardSource;
    /** Consulta sob demanda de preço em dinheiro (padrão: Travelpayouts só em `PROVIDER_MODE=live` com token; `null` desliga). */
    cashOnDemand?: MonthFareFetcher | null;
    /** Ambiente (padrão `process.env`): a coleta legada em segundo plano só é pedida em `PROVIDER_MODE=live`. */
    env?: Record<string, string | undefined>;
  } = {},
): Promise<AssistantReply> {
  const r = base(p);
  // robôs v1 (calendário Travelpayouts, Google): em modo mock nenhuma atualização em segundo plano, zero rede
  const legacyRefresh = !!opts.canRefresh && legacyCollectAllowed(opts.env ?? process.env);
  const nowDate = opts.now?.() ?? new Date();
  const today = nowDate.toISOString().slice(0, 10);
  // o menor preço do dia (calendário, férias flexíveis) não diz a cabine: vale como econômica se o cliente não pediu outra
  const cheapestCabin = !p.cabin || p.cabin === "economy" ? "economy" : null;

  if (p.intent === "ajuda") {
    r.text = "Eu acho passagens com preços reais. Me diga para onde quer ir e quando, do seu jeito. Por exemplo:";
    r.suggestions = EXAMPLES;
    return r;
  }
  if (r.question) {
    r.text = r.question.text;
    // quem pediu milhas já recebe a faixa do destino enquanto responde o que falta
    if (p.prefersMiles && p.destination) r.milesRef = milesRefForRoute(p.origin?.code ?? null, p.destination.code, p.cabin, p.program)?.line ?? null;
    if (p.missing[0] === "origem") r.suggestions = ["Guarulhos", "Galeão", "Curitiba", "Porto Alegre"];
    if (p.missing[0] === "data") r.suggestions = p.returnDate ? departuresBefore(p.returnDate, today) : ["dia 10/12", "de 10 a 20/12", "em março", "o mais barato em 2027"];
    if (p.intent === null) r.suggestions = EXAMPLES;
    return r;
  }

  if (p.intent === "simulador") {
    const raw = opts.rawText ?? "";
    const price = p.maxPrice ?? Number(/(\d+(?:[.,]\d+)?)\s*reais/.exec(raw)?.[1]?.replace(",", ".") ?? NaN);
    const bonus = Number(/(\d+)\s*%/.exec(raw)?.[1] ?? NaN);
    if (Number.isFinite(price) && price > 0) {
      const b = Number.isFinite(bonus) ? bonus : 0;
      const cost = Math.round((price / (1 + b / 100)) * 100) / 100;
      r.text = `Pagando ${brl(price)} por 1.000 pontos${b ? ` e transferindo com ${b}% de bônus` : ""} (paridade 1:1), cada 1.000 milhas saem por ${cost.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`;
    } else r.text = "Me diga quanto pagou por 1.000 pontos e o bônus de transferência (ex.: \"R$ 35 com 80% de bônus\") ou use o simulador completo.";
    r.link = { label: "Abrir o simulador de milhas", href: "/simulador" };
    return r;
  }

  const horizon = salesEnd(nowDate);
  if ((p.departDate && (p.departDate < today || p.departDate > horizon)) ||
      (p.returnDate && (p.returnDate < today || p.returnDate > horizon)) ||
      (p.dateWindow && (p.dateWindow.to < today || p.dateWindow.from > horizon)) ||
      (p.period && (p.period.toMonth < today.slice(0, 7) || p.period.fromMonth > horizon.slice(0, 7)))) {
    r.text = SALES_WINDOW_MESSAGE;
    return r;
  }

  const o = p.origin!.code;
  const d = p.destination?.code ?? "";
  // ida e volta: férias flexíveis, volta dita ou "ida e volta" pedido; as milhas viram 2 trechos
  const roundTrip = p.intent === "ferias" || p.tripType === "ida_e_volta" || !!p.returnDate;
  const legs: 1 | 2 = roundTrip ? 2 : 1;
  /** Programas da Award API v2 para quem pediu milhas (cabine pedida; sem cabine, econômica). */
  const loadAwards = async (window: { from: string; to: string } | null = null): Promise<AwardOptionsResult | null> => {
    if (!p.prefersMiles || !d || (p.intent !== "buscar" && p.intent !== "ferias")) return null;
    const source = await resolveAwardSource(opts.awards);
    const res = await findAwardOptions({ origin: o, destination: d, cabin: p.cabin, departDate: p.departDate, window, roundTrip, program: p.program }, source, nowDate);
    if (!res.options.length) return null;
    r.awardOptions = res.options;
    const from = res.viaHub ?? primaryAirportForPlace(o);
    r.awardLink = { label: `Ver rotas saindo de ${from} no Explorar`, href: `/explorar?de=${from}${res.viaHub ? "&conexoes=1" : ""}` };
    return res;
  };
  /** Travelpayouts sob demanda (só econômica): o padrão só existe em modo live com token; nos testes, injetado. */
  const cashFetcher = async (): Promise<MonthFareFetcher | null> => {
    if (opts.cashOnDemand !== undefined) return opts.cashOnDemand;
    const mon = await resolveMonitoring(opts.monitoring);
    return defaultCashOnDemand(process.env, mon?.repo.budget);
  };
  const economyOnly = !p.cabin || p.cabin === "economy";

  if (p.intent === "parceiros") {
    if (p.program && !d) {
      const pp = partnersOf(p.program);
      r.text = pp ? `Com ${pp.program.name} dá para emitir em ${pp.partners.length} companhias.` : "Não conheço esse programa.";
      r.cards = (pp?.partners ?? []).slice(0, 8).map((x) => ({ title: x.airlineName, subtitle: x.evidence === "oficial" ? "fonte oficial" : "fonte secundária", price: null }));
      r.link = { label: "Ver o mapa de parceiros", href: "/explorar#parceiros" };
      return r;
    }
    const rp = await partnersForRoute(o, d);
    if (rp.status === "ok") {
      r.text = `Voam direto de ${city(p.origin!.label)} para ${city(p.destination!.label)}: ${rp.airlines.map((a) => a.name).join(", ")}. ${rp.programs.length ? `Dá para emitir com ${rp.programs.map((m) => m.program.name).join(", ")}.` : "Nenhum programa validado emite nessas companhias."}`;
      r.cards = rp.programs.map((m) => ({ title: m.program.name, subtitle: `em ${m.via.map((v) => `${v.airlineName} (${v.evidence === "oficial" ? "fonte oficial" : "fonte secundária"})`).join(", ")}`, price: null, note: m.program.howToRedeem }));
    } else {
      // sem voo direto (ou sem malha da origem): quem opera no destino, com conexão
      const dest = await malha(d, false);
      const airlines = dest.data ? weeklyByAirline(dest.data.flights) : [];
      const programs = programsForAirlines(airlines.map((a) => a.code));
      const why = rp.status === "sem_voo_direto" ? `Não há voo direto de ${city(p.origin!.label)} para ${city(p.destination!.label)}` : `Ainda não tenho a malha aérea de ${city(p.origin!.label)}`;
      if (programs.length) {
        r.text = `${why}, mas com conexão as companhias que voam para ${city(p.destination!.label)} incluem ${airlines.slice(0, 5).map((a) => a.name).join(", ")}. Dá para emitir com ${programs.map((m) => m.program.name).join(", ")}.`;
        r.cards = programs.map((m) => ({ title: m.program.name, subtitle: `em ${m.via.map((v) => `${v.airlineName} (${v.evidence === "oficial" ? "fonte oficial" : "fonte secundária"})`).join(", ")}`, price: null, note: m.program.howToRedeem }));
      } else {
        r.text = `${why}, e ainda não tenho a malha de ${city(p.destination!.label)} para saber quais programas chegam lá.`;
        // consulta a malha do destino em segundo plano (gasta cota da AirLabs, com teto diário) e responde de novo
        if (opts.canRefresh && !dest.data) r.refresh = { url: `/api/parceiros?destino=${d}&consultar=1`, method: "GET" };
      }
    }
    r.link = { label: "Abrir o mapa de parceiros", href: "/explorar#parceiros" };
    return r;
  }

  if (p.intent === "explorar") {
    const month = p.period && p.period.fromMonth === p.period.toMonth ? Number(p.period.fromMonth.slice(5)) : p.dateWindow ? Number(p.dateWindow.from.slice(5, 7)) : 0;
    const length = exploreDuration(p.duration?.min ?? 6, p.duration?.max ?? 9);
    const res = await exploreAnywhere(o, month, length);
    let opts2 = res.options;
    if (p.maxPrice) opts2 = opts2.filter((x) => x.price <= p.maxPrice!);
    if (p.directOnly) opts2 = opts2.filter((x) => x.stops === 0);
    if (res.status !== "ok") {
      r.text = res.status === "limite" ? "Atingi o limite de consultas de hoje para descobrir destinos. Tente amanhã ou escolha um destino." : "Não consegui consultar destinos agora.";
      return r;
    }
    const period = month ? ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"][month - 1] : "nos próximos 6 meses";
    r.text = opts2.length
      ? `Saindo de ${city(p.origin!.label)}, ${length === 1 ? "num fim de semana" : length === 2 ? "por cerca de 1 semana" : "por cerca de 2 semanas"}, os destinos mais baratos ${month ? `em ${period}` : period} são estes (ida e volta, Google, consultado agora):`
      : "Não achei destinos com esses filtros.";
    r.cards = opts2.slice(0, 8).map((x) => ({
      title: `${x.name}${x.country ? ` · ${x.country}` : ""}`,
      subtitle: `${dayLabel(x.departDate)} → ${dayLabel(x.returnDate)}${x.airline ? ` · ${x.airline}` : ""}${stops(x.stops) ? ` · ${stops(x.stops)}` : ""}`,
      price: brl(x.price),
      href: `/busca?de=${o}&para=${x.code}&ida=${x.departDate}&volta=${x.returnDate}`,
    }));
    return r;
  }

  if (p.intent === "ferias") {
    const from = p.period?.fromMonth ?? p.dateWindow!.from.slice(0, 7);
    const to = p.period?.toMonth ?? p.dateWindow!.to.slice(0, 7);
    const q = { origin: o, destination: d, fromMonth: from < today.slice(0, 7) ? today.slice(0, 7) : from, toMonth: to, minDays: p.duration!.min, maxDays: p.duration!.max, directOnly: p.directOnly, maxPrice: p.maxPrice };
    // janela de dias (os próximos 3 meses presumidos, "fim de ano"…): o motor procura em meses inteiros, então a ida
    // é limitada aos dias da janela que o resumo mostra
    const win = p.period ? null : p.dateWindow;
    const inWin = (day: string) => !win || (day >= win.from && day <= win.to);
    const data = loadFlexData(store, q);
    const mon = await resolveMonitoring(opts.monitoring);
    if (mon?.repo.dailyLowestCash && (!p.cabin || p.cabin === "economy")) {
      const fromDate = `${q.fromMonth}-01`;
      const toDate = `${q.toMonth}-${String(daysInMonth(q.toMonth)).padStart(2, "0")}`;
      const revToDate = flexAddDays(toDate, q.maxDays);
      const [fwdRows, revRows] = await Promise.all([
        mon.repo.dailyLowestCash({
          origins: airportsFor(o),
          destinations: airportsFor(d),
          cabin: "economy",
          departFrom: fromDate,
          departTo: toDate,
          today,
          synthetic: mon.synthetic,
          directOnly: q.directOnly,
        }),
        mon.repo.dailyLowestCash({
          origins: airportsFor(d),
          destinations: airportsFor(o),
          cabin: "economy",
          departFrom: fromDate,
          departTo: revToDate,
          today,
          synthetic: mon.synthetic,
          directOnly: q.directOnly,
        }),
      ]).catch(() => [[], []] as const);
      for (const row of fwdRows) {
        data.outbound.push({
          date: row.departDate,
          brl: row.cashBrl,
          stops: row.stops,
          carrier: row.carrier,
          sourceId: row.providerId,
          observedAt: row.observedAt,
          key: row.fingerprint,
        });
      }
      for (const row of revRows) {
        data.inbound.push({
          date: row.departDate,
          brl: row.cashBrl,
          stops: row.stops,
          carrier: row.carrier,
          sourceId: row.providerId,
          observedAt: row.observedAt,
          key: row.fingerprint,
        });
      }
    }
    const res = computeWindows(q, { ...data, outbound: data.outbound.filter((f) => inWin(f.date)), roundTrips: data.roundTrips.filter((t) => inWin(t.departDate)) }, today);
    const qs = new URLSearchParams({ de: o, para: d, de_mes: q.fromMonth, ate_mes: q.toMonth, min: String(q.minDays), max: String(q.maxDays) });
    if (q.directOnly) qs.set("direto", "1");
    if (q.maxPrice) qs.set("teto", String(q.maxPrice));
    const best = res.windows[0];
    // o preço por período não separa a cabine: quem pediu outra que não a econômica precisa saber disso
    const anyCabin = p.cabin && CABIN_IN[p.cabin] ? ` (menor preço em qualquer cabine, não só ${CABIN_IN[p.cabin]})` : "";
    const stay = q.minDays === q.maxDays ? `${q.minDays} dias` : `${q.minDays} a ${q.maxDays} dias`;
    // sem preço no banco: consulta leve sob demanda (da origem; vazia, do hub de São Paulo) para a mesma janela
    const winFrom = win ? win.from : `${q.fromMonth}-01`;
    const winTo = win ? win.to : `${q.toMonth}-${String(daysInMonth(q.toMonth)).padStart(2, "0")}`;
    const awards = await loadAwards({ from: winFrom, to: winTo });
    const live = !best && economyOnly
      ? await onDemandCashReference(
          { origin: o, destination: d, outFrom: winFrom, outTo: winTo, today, directOnly: p.directOnly,
            back: { from: flexAddDays(winFrom, q.minDays), to: flexAddDays(winTo, q.maxDays), minDays: q.minDays, maxDays: q.maxDays } },
          await cashFetcher(),
          { now: nowDate },
        )
      : null;
    const cashSentence = best
      ? `A melhor janela que encontrei para ficar ${stay} em ${city(p.destination!.label)} é ${dayLabel(best.departDate)} → ${dayLabel(best.returnDate)} (${best.days} dias): ${brl(best.totalBrl)} ida e volta, ${carriers(best.carrier)}${anyCabin}.`
      : live
        ? onDemandSentence(live, p.origin!.label, p.destination!.label, stay, p.maxPrice)
        : `Ainda não tenho preço real para ficar ${stay} em ${city(p.destination!.label)} ${periodLabel(p)} (ida e volta).`;
    const cashPrice: CashPrice | null = best
      ? { brl: best.totalBrl, cabin: cheapestCabin, roundTrip: true, origin: o }
      : live
        ? { brl: live.totalBrl, cabin: "economy", roundTrip: live.roundTrip, origin: live.origin }
        : null;
    withMiles(r, p, milesRefForRoute(o, d, p.cabin, p.program, 2), cashSentence, cashPrice, awards);
    r.cards = res.windows.slice(0, 4).map((w) => ({
      title: `${dayLabel(w.departDate)} → ${dayLabel(w.returnDate)}`,
      subtitle: `${w.days} dias · ${carriers(w.carrier)}${stops(w.stops) ? ` · ${stops(w.stops)}` : ""}`,
      price: brl(w.totalBrl),
      note: w.ticket === "ida_e_volta" ? "bilhete único" : "2 bilhetes",
      href: `/busca?de=${o}&para=${d}&ida=${w.departDate}&volta=${w.returnDate}`,
    }));
    if (!best && live) r.cards = [onDemandCard(live, d, stay)];
    r.link = { label: "Ver mês a mês nas Férias flexíveis", href: `/ferias?${qs}` };
    if (legacyRefresh) r.refresh = { url: `/api/ferias/atualizar?${qs}`, method: "POST" };
    r.suggestions = p.prefersMiles ? milesSuggestions(p, awards, true) : ["e só voo direto?", "e em 3 semanas?", "e no segundo semestre?"];
    return r;
  }

  // ---- buscar ----
  if (!p.departDate && p.dateWindow) {
    // o dia mais barato da janela, só com as tarifas que atendem ao que o resumo diz (voo direto, cabine, teto)
    const from = p.dateWindow.from < today ? today : p.dateWindow.from;
    const to = p.dateWindow.to > horizon ? horizon : p.dateWindow.to;
    const mergedDays = dayPricesFor(store, o, d, from, to, p);
    const mon = await resolveMonitoring(opts.monitoring);
    if (mon?.repo.dailyLowestCash) {
      const monRows = await mon.repo
        .dailyLowestCash({
          origins: airportsFor(o),
          destinations: airportsFor(d),
          cabin: p.cabin ?? "economy",
          departFrom: from,
          departTo: to,
          today,
          synthetic: mon.synthetic,
          directOnly: p.directOnly,
        })
        .catch(() => []);
      for (const row of monRows) {
        if (mergedDays[row.departDate] === undefined || row.cashBrl < mergedDays[row.departDate]) {
          mergedDays[row.departDate] = row.cashBrl;
        }
      }
    }
    const all = Object.entries(mergedDays).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    const withinCap = p.maxPrice ? all.filter(([, price]) => price <= p.maxPrice!) : all;
    const qsCal = new URLSearchParams({ de: o, para: d, meses: refreshMonths(from, to).join(",") });
    if (legacyRefresh) r.refresh = { url: `/api/calendario?${qsCal}&atualizar=1`, method: "GET" };
    const milesRef = milesRefForRoute(o, d, p.cabin, p.program, legs);
    const awards = await loadAwards({ from, to });
    if (p.prefersMiles) r.suggestions = milesSuggestions(p, awards, roundTrip);
    const which = `${p.directOnly ? " em voo direto" : ""}${p.cabin && CABIN_IN[p.cabin] ? ` ${CABIN_IN[p.cabin]}` : ""}`;
    const span = `entre ${dayLabel(from)} e ${dayLabel(to)}`;
    if (!all.length) {
      const live = economyOnly
        ? await onDemandCashReference({ origin: o, destination: d, outFrom: from, outTo: to, today, directOnly: p.directOnly }, await cashFetcher(), { now: nowDate })
        : null;
      if (live) {
        withMiles(r, p, milesRef, onDemandSentence(live, p.origin!.label, p.destination!.label, null, p.maxPrice), { brl: live.totalBrl, cabin: "economy", roundTrip: false, origin: live.origin }, awards);
        r.cards = [onDemandCard(live, d, null)];
        r.link = { label: `Ver os voos de ${dayLabel(live.outDate)}`, href: `/busca?de=${live.origin}&para=${d}&ida=${live.outDate}` };
        return r;
      }
      withMiles(r, p, milesRef, `Ainda não tenho preço real para ${city(p.destination!.label)}${which} ${span}.`, null, awards);
      r.link = { label: "Abrir a busca", href: `/busca?de=${o}&para=${d}&ida=${from}` };
      return r;
    }
    // nenhum dia dentro do teto: mostra o menor preço que existe, dizendo que ele passa do teto
    const days = withinCap.length ? withinCap : all;
    const [bestDay, bestPrice] = days[0];
    const route = `de ${city(p.origin!.label)} a ${city(p.destination!.label)}${which}`;
    withMiles(r, p, milesRef, withinCap.length
      ? `O dia mais barato para ir ${route} ${span} é ${dayLabel(bestDay)}: a partir de ${brl(bestPrice)} só ida.`
      : `${span.charAt(0).toUpperCase()}${span.slice(1)}, não achei dia por até ${brl(p.maxPrice!)} para ir ${route}: o mais barato é ${dayLabel(bestDay)}, a partir de ${brl(bestPrice)} só ida.`,
      { brl: bestPrice, cabin: cheapestCabin, roundTrip: false, origin: o }, awards);
    r.cards = days.slice(0, 5).map(([day, price]) => ({
      title: dayLabel(day),
      subtitle: `menor preço do dia${which}, só ida`,
      price: brl(price),
      href: `/busca?de=${o}&para=${d}&ida=${day}`,
    }));
    r.link = { label: `Ver os voos de ${dayLabel(bestDay)}`, href: `/busca?de=${o}&para=${d}&ida=${bestDay}` };
    return r;
  }

  const res = await searchWithMonitoringAwards(
    store,
    { origin: o, destination: d, departDate: p.departDate!, returnDate: p.returnDate, cabin: p.cabin ?? "any" },
    opts.monitoring ? { repo: opts.monitoring.repo, now: opts.now?.() } : undefined,
  );
  let trips = res.trips.filter((t) => !p.program || t.program === p.program);
  if (p.directOnly) trips = trips.filter((t) => (t.out.stops ?? 1) === 0 && (!t.back || (t.back.stops ?? 1) === 0));
  if (p.maxPrice) trips = trips.filter((t) => t.totalBrl == null || t.totalBrl <= p.maxPrice!);
  const qs = new URLSearchParams({ de: o, para: d, ida: p.departDate! });
  if (p.returnDate) qs.set("volta", p.returnDate);
  if (legacyRefresh && res.onDemand) r.refresh = { url: `/api/voos/atualizar?${qs}`, method: "POST" };
  r.link = { label: "Ver todos os voos e filtros", href: `/busca?${qs}` };
  const when = p.returnDate ? `de ${dayLabel(p.departDate!)} a ${dayLabel(p.returnDate)}` : `em ${dayLabel(p.departDate!)}`;
  const milesRef = milesRefForRoute(o, d, p.cabin, p.program, legs);
  const awards = await loadAwards();
  if (p.prefersMiles) r.suggestions = milesSuggestions(p, awards, roundTrip);
  if (!trips.length) {
    const nights = p.returnDate ? Math.round((Date.parse(p.returnDate) - Date.parse(p.departDate!)) / 86_400_000) : 0;
    const live = economyOnly
      ? await onDemandCashReference(
          { origin: o, destination: d, outFrom: p.departDate!, outTo: p.departDate!, today, directOnly: p.directOnly,
            back: p.returnDate ? { from: p.returnDate, to: p.returnDate, minDays: nights, maxDays: nights } : null },
          await cashFetcher(),
          { now: nowDate },
        )
      : null;
    // ida e volta pedida: só serve a referência que também tem a volta
    if (live && live.roundTrip === !!p.returnDate) {
      withMiles(r, p, milesRef, onDemandSentence(live, p.origin!.label, p.destination!.label, null, p.maxPrice), { brl: live.totalBrl, cabin: "economy", roundTrip: live.roundTrip, origin: live.origin }, awards);
      r.cards = [onDemandCard(live, d, null)];
      return r;
    }
    const nearby = res.legs[0].nearby.filter((n) => n.lowestBrl !== null);
    withMiles(r, p, milesRef, `Ainda não tenho preço real de ${city(p.origin!.label)} para ${city(p.destination!.label)} ${when}${p.directOnly ? " em voo direto" : ""}.${nearby.length ? " Há preço em datas próximas:" : ""}`, null, awards);
    r.cards = nearby.slice(0, 4).map((n) => ({
      title: dayLabel(n.date),
      subtitle: "menor preço do dia, só ida",
      price: brl(n.lowestBrl!),
      href: `/busca?de=${o}&para=${d}&ida=${n.date}`,
    }));
    return r;
  }
  const t = trips[0];
  const describeLeg = (leg: Trip["out"]) =>
    [carriers(leg.carrier), stops(leg.stops) ?? "escalas não informadas", dur(leg.durationMin)].filter(Boolean).join(", ");
  const first = t.back ? `ida com ${describeLeg(t.out)} e volta com ${describeLeg(t.back)}` : describeLeg(t.out);
  const cash = t.kind === "cash" && t.totalBrl != null ? { brl: t.totalBrl, cabin: !t.back || t.back.cabin === t.out.cabin ? t.out.cabin : null, roundTrip: !!t.back, origin: o } : null;
  withMiles(r, p, milesRef, `Achei ${trips.length} ${trips.length === 1 ? "opção real" : "opções reais"} de ${city(p.origin!.label)} para ${city(p.destination!.label)} ${when}. A mais barata: ${t.totalBrl != null ? brl(t.totalBrl) : "—"}${p.returnDate ? " ida e volta" : ""} (${first}).`, cash, awards);
  r.cards = trips.slice(0, 3).map((x) => tripCard(x, o, d));
  if (!p.prefersMiles) r.suggestions = p.returnDate ? ["e só voo direto?", "e saindo um dia antes?"] : ["e voltando uma semana depois?", "e só voo direto?"];
  return r;
}
