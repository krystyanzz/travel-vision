import type { NormalizedFare, ParsedAlertDraft, Verdict, ScoringResult } from "../../../src/core/contracts";
import { bookingActionForDisplay } from "../../../src/core/search/brazilBookingLinks";
import { bookingDestination } from "../../../src/core/search/bookingDomains";
import { cabinSchema, iataSchema } from "../../../src/core/contracts";
import { isBookableCivilDate } from "../../../src/core/search/query";
import { publicUrl } from "./config";
import type { Button, TelegramCard } from "./client";

type AvailabilityLevel = NormalizedFare["availability"];

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const verdictLabels: Record<Verdict, string> = { MILES: "VALE MILHAS", CASH: "VALE DINHEIRO", HOLD: "AGUARDAR" };
const availabilityLabels: Record<AvailabilityLevel, string> = {
  confirmed: "Preço confirmado",
  cached: "Tarifa em cache · confirmar no site",
  unconfirmed: "Tarifa em cache · confirmar no site",
  historical: "Referência histórica",
  mock: "Demonstração",
};
export const cabinLabels = { economy: "Econômica", premium_economy: "Econômica premium", business: "Executiva", first: "Primeira classe" };
const date = (value: string) => value.split("-").reverse().join("/");
const brl = (value?: number | null) => value == null ? "—" : money.format(value);
const escape = (value: string) => value.replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character]!);

export interface OfferRow {
  label: string;
  cabin?: keyof typeof cabinLabels;
  program?: string;
  miles?: number;
  taxesBrl?: number | null;
  cashBrl?: number | null;
  cpmBrl: number | null;
  score: number;
  verdict: Verdict;
  availability?: AvailabilityLevel;
}

export function offerLabel(offer: { origin: string; destination: string; departDate: string }) {
  return offer.origin + " → " + offer.destination + " · " + date(offer.departDate);
}

export function offerRow(
  offer: ScoringResult & { origin: string; destination: string; departDate: string; availability?: AvailabilityLevel; cabin?: OfferRow["cabin"]; program?: string; programName?: string },
): OfferRow {
  const { pricing, cpm, dealScore } = offer;
  return {
    label: offerLabel(offer), cabin: offer.cabin, program: offer.programName ?? offer.program,
    miles: pricing.miles, taxesBrl: pricing.taxesBrl, cashBrl: pricing.cashReferenceBrl ?? pricing.cashBrl,
    cpmBrl: cpm.achievedBrl, score: dealScore.total, verdict: cpm.verdict, availability: offer.availability,
  };
}

export function offerDetails(row: Pick<OfferRow, "cabin" | "program" | "availability" | "miles">) {
  const status = row.availability && availabilityLabels[row.availability];
  const award = row.miles == null ? undefined : row.availability === "confirmed"
    ? "Resgate disponível" : "Sem assento garantido";
  return [row.cabin && cabinLabels[row.cabin], row.program, status, award].filter(Boolean).join(" · ");
}

function formatVerticalOffer(row: OfferRow): string {
  const lines = ["<b>" + escape(row.label) + "</b>"];
  if (row.miles !== undefined) {
    const milesText = integer.format(row.miles) + " + " + (row.taxesBrl == null ? "taxas indisponíveis" : brl(row.taxesBrl));
    lines.push("Milhas + taxas: " + escape(milesText));
  }
  if (row.cashBrl != null) lines.push("Dinheiro: " + brl(row.cashBrl));
  if (row.cpmBrl != null) lines.push("CPM (R$/milheiro): " + brl(row.cpmBrl));
  if (offerDetails(row)) lines.push("Status: " + escape(offerDetails(row)));
  lines.push("Deal Score: " + row.score + "/100 · " + verdictLabels[row.verdict]);
  return lines.join("\n");
}

export function formatOffers(title: string, offers: OfferRow[], buttons: Button[] = [], note?: string): TelegramCard {
  const data = offers.map(row => [[row.label, offerDetails(row)].filter(Boolean).join("\n"), row.miles === undefined ? "—"
    : integer.format(row.miles) + " + " + (row.taxesBrl == null ? "taxas indisponíveis" : brl(row.taxesBrl)),
    brl(row.cashBrl), brl(row.cpmBrl), row.score + "/100", verdictLabels[row.verdict]]);
  const headers = ["Voo", "Milhas + taxas (BRL)", "Dinheiro (BRL)", "CPM (R$/milheiro)", "Deal Score", "Veredito"];
  const cells = [headers, ...data].map((row, index) => row.map((value, column) => ({
    text: value, align: column === 0 || column === 5 ? "left" as const : "right" as const, valign: "middle" as const,
    ...(index === 0 ? { is_header: true as const } : {}),
  })));
  return {
    rich: { blocks: [{ type: "paragraph", text: title }, { type: "table", cells, is_compact: true },
      ...(note ? [{ type: "paragraph" as const, text: note }] : [])] },
    fallback: ["<b>" + escape(title) + "</b>", ...offers.map(formatVerticalOffer), ...(note ? [escape(note)] : [])].join("\n\n"),
    keyboard: buttons.length ? { inline_keyboard: [buttons] } : undefined,
  };
}

export function draftSummary(draft: ParsedAlertDraft): string {
  return [
    draft.originIatas.join(", ") + " → " + draft.destinationIatas.join(", "),
    "Embarque de " + date(draft.departFrom) + " a " + date(draft.departTo),
    draft.cabins.map(cabin => cabinLabels[cabin]).join(", ") + (draft.directOnly ? " · somente voos diretos" : ""),
    "Modalidade: " + ({ both: "milhas ou dinheiro", award: "milhas", cash: "dinheiro" })[draft.mode],
    ...(draft.programs.length ? ["Programas: " + draft.programs.map(program => program.replaceAll("_", " ")).join(", ")] : []),
    ...(draft.maxMiles != null ? ["Até " + integer.format(draft.maxMiles) + " milhas"] : []),
    ...(draft.maxCashBrl != null ? ["Até " + brl(draft.maxCashBrl)] : []),
    draft.minDealScore ? "Deal Score mínimo: " + draft.minDealScore + "/100" : "Sem exigência de Deal Score mínimo.",
  ].join("\n");
}

export function offerUrl(fare: Pick<NormalizedFare, "kind" | "origin" | "destination" | "departDate" | "returnDate" | "cabin" | "operatingCarriers" | "deepLink">, base?: string) {
  if (fare.kind !== "cash") return publicUrl("/explorar", base);
  const { url } = bookingActionForDisplay({ ...fare, rawUrl: fare.deepLink, carrier: fare.operatingCarriers[0] });
  if (url.startsWith("/api/voos/comprar?")) return publicUrl(url, base);
  return bookingDestination(url)?.url.href ?? publicUrl("/explorar", base);
}

// Links gerados pela IA não têm contexto de checkout confiável.
export function filterAssistantLinks(text: string, base?: string, now = new Date()) {
  return text.replace(/(?:https?:\/\/|www\.|\/api\/voos\/comprar\?)[^\s<>]+|\b(?:[\w-]+\.)+[a-z]{2,}(?:[/?#][^\s<>]*)?/gi,
    raw => {
      const value = raw.replace(/[.,;!?)\]]+$/, "");
      if (!value.startsWith("/api/voos/comprar?")) return bookingDestination(value)?.url.href ?? "";
      const params = new URLSearchParams(value.slice(value.indexOf("?") + 1));
      const origin = iataSchema.safeParse(params.get("de"));
      const destination = iataSchema.safeParse(params.get("para"));
      const cabin = cabinSchema.safeParse(params.get("cabine") ?? "economy");
      const departDate = params.get("ida") ?? "";
      const returnDate = params.get("volta") || undefined;
      if (!origin.success || !destination.success || origin.data === destination.data || !cabin.success
        || !isBookableCivilDate(departDate, now) || (returnDate && (returnDate < departDate || !isBookableCivilDate(returnDate, now)))) return "";
      return offerUrl({ kind: "cash", origin: origin.data, destination: destination.data, cabin: cabin.data,
        departDate, returnDate, operatingCarriers: [] }, base);
    }).replace(/\baviasales\b/gi, "");
}

export function httpsUrl(raw?: string): string | undefined {
  try {
    const url = new URL(raw ?? "");
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}
