import { SALES_HORIZON_DAYS } from "@/core/search/query";
import type { Cabin, ParsedAlertDraft } from "@/core/contracts";
import type { AssistantReply } from "@/core/assistant/reply";

type AlertProgram = ParsedAlertDraft["programs"][number];

const VALID_PROGRAMS = new Set<AlertProgram>([
  "smiles",
  "latam_pass",
  "azul_fidelidade",
  "tap",
  "aeroplan",
  "united",
  "aa",
  "lifemiles",
  "flying_blue",
  "avios",
  "virgin",
  "alaska",
  "delta",
]);

const CIVIL = /^\d{4}-\d{2}-\d{2}$/;
const PROGRAM_ALIAS: Record<string, string> = {
  latampass: "latam_pass",
  azul: "azul_fidelidade",
};

/** Normaliza códigos metropolitanos (SAO, RIO, BHZ) para o aeroporto principal aceito pelo motor de alertas. */
const METRO_MAIN: Record<string, string> = {
  SAO: "GRU",
  RIO: "GIG",
  BHZ: "CNF",
  LON: "LHR",
  NYC: "JFK",
  PAR: "CDG",
  ROM: "FCO",
  MIL: "MXP",
  BUE: "EZE",
  TYO: "HND",
  WAS: "IAD",
  CHI: "ORD",
};

const CABIN_PT: Record<Cabin, string> = {
  economy: "Econômica",
  premium_economy: "Premium Eco",
  business: "Executiva",
  first: "Primeira",
};

function toAirportIata(code: string | undefined | null): string | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) return null;
  return METRO_MAIN[upper] ?? upper;
}

function addDays(civilDate: string, days: number): string {
  const d = new Date(`${civilDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(last).padStart(2, "0")}`;
}

function parseCardPriceBrl(price: string | null | undefined): number | null {
  if (!price || !/R\$/.test(price)) return null;
  const digits = price.replace(/[^\d]/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export interface AssistantWatchDraft {
  summary: string;
  windowLabel: string;
  thresholdLabel: string;
  samplePrompt: string;
  draft: ParsedAlertDraft;
}

/**
 * Converte uma resposta concreta do Assistente (origem + destino resolvidos) em um rascunho de alerta
 * pronto para salvar e conectar no Telegram sem obrigar o cliente a redigitar rota, datas ou teto.
 */
export function buildAssistantAlertDraft(reply: AssistantReply, now = new Date()): AssistantWatchDraft | null {
  const p = reply.parsed;
  if (reply.question) return null;
  if (p.intent !== "buscar" && p.intent !== "ferias") return null;

  const origin = toAirportIata(p.origin?.code);
  const destination = toAirportIata(p.destination?.code);
  if (!origin || !destination || origin === destination) return null;

  const today = now.toISOString().slice(0, 10);
  const maxDate = addDays(today, SALES_HORIZON_DAYS);

  let departFrom = today;
  let departTo = addDays(today, 90);
  let windowLabel = "próximos 90 dias";

  if (p.departDate && CIVIL.test(p.departDate)) {
    departFrom = p.departDate < today ? today : p.departDate;
    departTo = p.returnDate && CIVIL.test(p.returnDate) && p.returnDate >= departFrom
      ? p.returnDate
      : addDays(departFrom, 7);
    windowLabel = `${departFrom.slice(8)}/${departFrom.slice(5, 7)} a ${departTo.slice(8)}/${departTo.slice(5, 7)}`;
  } else if (p.dateWindow) {
    departFrom = p.dateWindow.from < today ? today : p.dateWindow.from;
    departTo = p.dateWindow.to >= departFrom ? p.dateWindow.to : addDays(departFrom, 30);
    windowLabel = `${departFrom.slice(8)}/${departFrom.slice(5, 7)} a ${departTo.slice(8)}/${departTo.slice(5, 7)}`;
  } else if (p.period) {
    const start = `${p.period.fromMonth}-01`;
    const end = monthEnd(p.period.toMonth);
    departFrom = start < today ? today : start;
    departTo = end >= departFrom ? end : addDays(departFrom, 30);
    windowLabel = p.period.fromMonth === p.period.toMonth
      ? p.period.fromMonth.split("-").reverse().join("/")
      : `${p.period.fromMonth.split("-").reverse().join("/")} a ${p.period.toMonth.split("-").reverse().join("/")}`;
  }

  if (departTo > maxDate) departTo = maxDate;
  if (departFrom > departTo) departFrom = departTo;
  if (Date.parse(`${departTo}T00:00:00Z`) - Date.parse(`${departFrom}T00:00:00Z`) < 0) {
    departTo = addDays(departFrom, 7);
  }

  const cabin: Cabin = p.cabin ?? "economy";
  const cheapestCardPrice = reply.cards
    .map((c) => parseCardPriceBrl(c.price))
    .filter((v): v is number => v != null)
    .sort((a, b) => a - b)[0] ?? null;

  const maxCashBrl = p.maxPrice ?? (cheapestCardPrice ? Math.round(cheapestCardPrice * 0.95) : undefined);
  const brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  const thresholdLabel = maxCashBrl
    ? `abaixo de ${brlFmt.format(maxCashBrl)} (ou resgate vantajoso)`
    : "qualquer queda relevante em milhas ou dinheiro";

  const originCity = p.origin?.label.replace(/\s*\([A-Z]{3}\)$/, "") ?? origin;
  const destCity = p.destination?.label.replace(/\s*\([A-Z]{3}\)$/, "") ?? destination;

  const mappedProgram = p.program ? PROGRAM_ALIAS[p.program] ?? p.program : null;
  const validProgram = mappedProgram && VALID_PROGRAMS.has(mappedProgram as AlertProgram) ? (mappedProgram as AlertProgram) : null;

  const draft: ParsedAlertDraft = {
    name: `${origin} → ${destination} (${CABIN_PT[cabin]})`,
    originIatas: [origin],
    destinationIatas: [destination],
    departFrom,
    departTo,
    cabins: [cabin],
    mode: "both",
    programs: validProgram ? [validProgram] : [],
    maxCashBrl,
    directOnly: p.directOnly,
    minSeats: 1,
    minDealScore: 60,
    verdictFilter: [],
    cooldownSeconds: 86_400,
    isActive: true,
  };

  const samplePrompt = [
    `${origin} pra ${destCity}`,
    cabin !== "economy" ? CABIN_PT[cabin].toLowerCase() : null,
    windowLabel,
    maxCashBrl ? `abaixo de ${brlFmt.format(maxCashBrl)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    summary: `${originCity} (${origin}) → ${destCity} (${destination}) · ${CABIN_PT[cabin]}`,
    windowLabel,
    thresholdLabel,
    samplePrompt,
    draft,
  };
}


export interface FlexAlertInput {
  origin: string;
  destination: string;
  fromMonth: string;
  toMonth: string;
  directOnly?: boolean;
  maxPrice?: number | null;
  bestTotalBrl?: number | null;
}

/**
 * Converte uma pesquisa da página `/ferias` em rascunho de alerta pré-preenchido para o Telegram,
 * preservando origem, destino, janela mensal e teto em dinheiro.
 */
export function buildFlexAlertDraft(input: FlexAlertInput, now = new Date()): AssistantWatchDraft | null {
  const origin = toAirportIata(input.origin);
  const destination = toAirportIata(input.destination);
  if (!origin || !destination || origin === destination) return null;
  if (!/^\d{4}-\d{2}$/.test(input.fromMonth) || !/^\d{4}-\d{2}$/.test(input.toMonth)) return null;

  const today = now.toISOString().slice(0, 10);
  const maxDate = addDays(today, SALES_HORIZON_DAYS);
  const start = `${input.fromMonth}-01`;
  const end = monthEnd(input.toMonth >= input.fromMonth ? input.toMonth : input.fromMonth);

  let departFrom = start < today ? today : start;
  let departTo = end > maxDate ? maxDate : end;
  if (departFrom > departTo) departFrom = departTo;

  const maxCashBrl =
    input.maxPrice != null && Number.isFinite(input.maxPrice) && input.maxPrice > 0
      ? Math.round(input.maxPrice)
      : input.bestTotalBrl != null && Number.isFinite(input.bestTotalBrl) && input.bestTotalBrl > 0
        ? Math.round(input.bestTotalBrl * 0.95)
        : undefined;

  const windowLabel =
    input.fromMonth === input.toMonth
      ? input.fromMonth.split("-").reverse().join("/")
      : `${input.fromMonth.split("-").reverse().join("/")} a ${input.toMonth.split("-").reverse().join("/")}`;

  const brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  const thresholdLabel = maxCashBrl
    ? `abaixo de ${brlFmt.format(maxCashBrl)}`
    : "qualquer queda relevante em dinheiro";

  const draft: ParsedAlertDraft = {
    name: `${origin} → ${destination} (Férias)`,
    originIatas: [origin],
    destinationIatas: [destination],
    departFrom,
    departTo,
    cabins: ["economy"],
    mode: "cash",
    programs: [],
    maxCashBrl,
    directOnly: Boolean(input.directOnly),
    minSeats: 1,
    minDealScore: 0,
    verdictFilter: [],
    cooldownSeconds: 86_400,
    isActive: true,
  };

  return {
    summary: `${origin} → ${destination} · Econômica`,
    windowLabel,
    thresholdLabel,
    samplePrompt: `${origin} pra ${destination} · ${windowLabel}${maxCashBrl ? ` · até ${brlFmt.format(maxCashBrl)}` : ""}`,
    draft,
  };
}
