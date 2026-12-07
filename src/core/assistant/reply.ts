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
import { assumptions, nextQuestion, summary } from "./describe";
import type { Parsed } from "./parse";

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
}

const brl = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }).format(n);
const intFmt = new Intl.NumberFormat("pt-BR");
const CABIN_PT: Record<string, string> = { economy: "Econômica", premium_economy: "Premium", business: "Executiva", first: "Primeira" };
/** "na executiva": a cabine pedida no meio da frase (econômica é o padrão e não aparece). */
const CABIN_IN: Record<string, string> = { premium_economy: "na premium", business: "na executiva", first: "na primeira classe" };
/** Programas que o entendimento escreve de um jeito e a tabela de faixas típicas de outro. */
const SPOT_PROGRAM: Record<string, string> = { latampass: "latam_pass", azul: "azul_fidelidade" };

interface MilesRef {
  /** Linha à parte, mostrada uma vez na resposta. */
  line: string;
  /** Frase que abre a resposta quando o cliente pediu milhas. */
  lead: string;
  /** A faixa típica escolhida, base do ponto de equilíbrio. */
  spot: SweetSpot;
  /** A faixa vale a partir da própria origem (sem voo extra até outra cidade). */
  fromOrigin: boolean;
}

/** Referência honesta de faixa em milhas para a rota (sempre rotulada como referência, nunca disponibilidade ao vivo). */
function milesRefForRoute(origin: string | null, destination: string, cabin: Parsed["cabin"], program: string | null): MilesRef | null {
  // cidade com vários aeroportos (SAO, RIO, PAR…) casa com as faixas dos seus aeroportos, como na busca de voos
  const filters = { origins: origin ? airportsFor(origin) : [], destinations: airportsFor(destination), ...(cabin ? { cabin } : {}) };
  const pick = (list: SweetSpotMatch[]) => list.find((m) => !cabin && m.spot.cabin === "economy") ?? list[0];
  // o programa que o cliente citou vem primeiro (mesmo que só tenha faixa de outra cabine, que fica rotulada);
  // sem faixa dele na rota, vale a melhor faixa da rota, com o nome do programa à vista
  const cited = program ? pick(findSweetSpots({ ...filters, programs: [SPOT_PROGRAM[program] ?? program] })) : undefined;
  const chosen = cited ?? pick(findSweetSpots(filters));
  if (!chosen) return null;
  const s = chosen.spot;
  const cab = cabin || s.cabin !== "economy" ? ` (${(CABIN_PT[s.cabin] ?? s.cabin).toLowerCase()})` : "";
  const range = `${intFmt.format(s.typicalMilesFrom)} a ${intFmt.format(s.typicalMilesTo)} milhas por trecho`;
  return {
    line: `Em milhas${cab}: ${range} · ${s.programName} (faixa típica, assento não confirmado).`,
    lead: `Em milhas${cab}, a referência é de ${range} pelo programa ${s.programName} (faixa típica, sem assento confirmado).`,
    spot: s,
    fromOrigin: chosen.originMatch === "direct",
  };
}

/** O preço em dinheiro que a resposta mostra, para comparar com a faixa em milhas. */
interface CashPrice {
  brl: number;
  /** Cabine da tarifa; null quando não dá para saber. */
  cabin: string | null;
  roundTrip: boolean;
}

const cpmBrl = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }).format(n);
/** Arredonda para baixo: é um teto, então "abaixo de ~26 mil" nunca promete mais do que a conta dá. */
const milesApprox = (n: number) =>
  n >= 10_000 ? `${intFmt.format(Math.floor(n / 1000))} mil` : n >= 1_000 ? `${(Math.floor(n / 100) / 10).toLocaleString("pt-BR")} mil` : intFmt.format(n);

/**
 * Uma frase de ponto de equilíbrio com as hipóteses à vista: o milheiro de referência do programa da faixa típica
 * e as taxas estimadas dela. Só compara o comparável (mesma cabine, saindo da própria origem); senão, null.
 */
function breakEvenSentence(ref: MilesRef, cash: CashPrice): string | null {
  const s = ref.spot;
  if (!ref.fromOrigin || cash.cabin !== s.cabin) return null;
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

/** Quem pediu milhas lê as milhas primeiro; nos demais casos a referência vira uma linha à parte, uma vez só. */
function withMiles(r: AssistantReply, p: Parsed, ref: MilesRef | null, cashSentence: string, cash: CashPrice | null = null) {
  // o ponto de equilíbrio entra na mesma linha da referência (ou no texto, para quem pediu milhas): uma frase só
  const breakEven = ref && cash ? breakEvenSentence(ref, cash) : null;
  if (!p.prefersMiles) {
    r.text = cashSentence;
    r.milesRef = ref ? [ref.line, breakEven].filter(Boolean).join(" ") : null;
    return;
  }
  const lead = ref ? `${ref.lead} Em dinheiro, ` : "Ainda não tenho referência em milhas para esta rota. Em dinheiro, ";
  r.text = lead + cashSentence.charAt(0).toLowerCase() + cashSentence.slice(1) + (breakEven ? ` ${breakEven}` : "");
  r.milesRef = null;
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
  const href = `/busca?de=${origin}&para=${destination}&ida=${t.out.date}${t.back ? `&volta=${t.back.date}` : ""}`;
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
  opts: { rawText?: string; canRefresh?: boolean; now?: () => Date; monitoring?: AssistantMonitoringSource } = {},
): Promise<AssistantReply> {
  const r = base(p);
  const today = (opts.now?.() ?? new Date()).toISOString().slice(0, 10);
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

  const o = p.origin!.code;
  const d = p.destination?.code ?? "";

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
    withMiles(r, p, milesRefForRoute(o, d, p.cabin, p.program), best
      ? `A melhor janela que encontrei para ficar ${q.minDays === q.maxDays ? `${q.minDays}` : `${q.minDays} a ${q.maxDays}`} dias em ${city(p.destination!.label)} é ${dayLabel(best.departDate)} → ${dayLabel(best.returnDate)} (${best.days} dias): ${brl(best.totalBrl)} ida e volta, ${carriers(best.carrier)}${anyCabin}.`
      : `Ainda não tenho preço real para essa viagem no período.`,
      best ? { brl: best.totalBrl, cabin: cheapestCabin, roundTrip: true } : null);
    r.cards = res.windows.slice(0, 4).map((w) => ({
      title: `${dayLabel(w.departDate)} → ${dayLabel(w.returnDate)}`,
      subtitle: `${w.days} dias · ${carriers(w.carrier)}${stops(w.stops) ? ` · ${stops(w.stops)}` : ""}`,
      price: brl(w.totalBrl),
      note: w.ticket === "ida_e_volta" ? "bilhete único" : "2 bilhetes",
      href: `/busca?de=${o}&para=${d}&ida=${w.departDate}&volta=${w.returnDate}`,
    }));
    r.link = { label: "Ver mês a mês nas Férias flexíveis", href: `/ferias?${qs}` };
    if (opts.canRefresh) r.refresh = { url: `/api/ferias/atualizar?${qs}`, method: "POST" };
    r.suggestions = ["e só voo direto?", "e em 3 semanas?", "e no segundo semestre?"];
    return r;
  }

  // ---- buscar ----
  if (!p.departDate && p.dateWindow) {
    // o dia mais barato da janela, só com as tarifas que atendem ao que o resumo diz (voo direto, cabine, teto)
    const from = p.dateWindow.from < today ? today : p.dateWindow.from;
    const to = p.dateWindow.to;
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
    if (opts.canRefresh) r.refresh = { url: `/api/calendario?${qsCal}&atualizar=1`, method: "GET" };
    const milesRef = milesRefForRoute(o, d, p.cabin, p.program);
    const which = `${p.directOnly ? " em voo direto" : ""}${p.cabin && CABIN_IN[p.cabin] ? ` ${CABIN_IN[p.cabin]}` : ""}`;
    const span = `entre ${dayLabel(from)} e ${dayLabel(to)}`;
    if (!all.length) {
      withMiles(r, p, milesRef, `Ainda não tenho preço real para ${city(p.destination!.label)}${which} ${span}.`);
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
      { brl: bestPrice, cabin: cheapestCabin, roundTrip: false });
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
  if (opts.canRefresh && res.onDemand) r.refresh = { url: `/api/voos/atualizar?${qs}`, method: "POST" };
  r.link = { label: "Ver todos os voos e filtros", href: `/busca?${qs}` };
  const when = p.returnDate ? `de ${dayLabel(p.departDate!)} a ${dayLabel(p.returnDate)}` : `em ${dayLabel(p.departDate!)}`;
  const milesRef = milesRefForRoute(o, d, p.cabin, p.program);
  if (!trips.length) {
    const nearby = res.legs[0].nearby.filter((n) => n.lowestBrl !== null);
    withMiles(r, p, milesRef, `Ainda não tenho preço real de ${city(p.origin!.label)} para ${city(p.destination!.label)} ${when}${p.directOnly ? " em voo direto" : ""}.${nearby.length ? " Há preço em datas próximas:" : ""}`);
    r.cards = nearby.slice(0, 4).map((n) => ({
      title: dayLabel(n.date),
      subtitle: "menor preço do dia, só ida",
      price: brl(n.lowestBrl!),
      href: `/busca?de=${o}&para=${d}&ida=${n.date}`,
    }));
    return r;
  }
  const t = trips[0];
  const first = [carriers(t.out.carrier), stops(t.out.stops), t.back ? (dur(t.out.durationMin) ? `ida em ${dur(t.out.durationMin)}` : null) : dur(t.out.durationMin)].filter(Boolean).join(", ");
  const cash = t.kind === "cash" && t.totalBrl != null ? { brl: t.totalBrl, cabin: !t.back || t.back.cabin === t.out.cabin ? t.out.cabin : null, roundTrip: !!t.back } : null;
  withMiles(r, p, milesRef, `Achei ${trips.length} ${trips.length === 1 ? "opção real" : "opções reais"} de ${city(p.origin!.label)} para ${city(p.destination!.label)} ${when}. A mais barata: ${t.totalBrl != null ? brl(t.totalBrl) : "—"}${p.returnDate ? " ida e volta" : ""} (${first}).`, cash);
  r.cards = trips.slice(0, 3).map((x) => tripCard(x, o, d));
  r.suggestions = p.returnDate ? ["e só voo direto?", "e saindo um dia antes?"] : ["e voltando uma semana depois?", "e só voo direto?"];
  return r;
}
