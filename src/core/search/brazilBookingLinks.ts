import { bookingDestination } from "./bookingDomains";
import type { Cabin } from "../types";

export interface BrazilianBookingInput {
  rawUrl?: string | null;
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
  cabin?: Cabin | "any" | null;
  carrier?: string | null;
  carrierName?: string | null;
}

export interface BrazilianPartnerAction {
  url: string;
  kind: "checkout" | "search" | "portal";
  label: string;
  /** Nome curto do destino da compra (ex.: "Copa Airlines", "LATAM", "Decolar"). */
  targetName: string;
}

const SKYSCANNER_CABIN: Record<Cabin, string> = {
  economy: "economy",
  premium_economy: "premiumeconomy",
  business: "business",
  first: "first",
};

export const FOREIGN_SELLER_PATTERNS = [
  /aviasales/i,
  /trip\.com/i,
  /kiwi\.com/i,
  /\bmytrip\b/i,
  /\bgotogate\b/i,
  /\bedreams\b/i,
  /\bopodo\b/i,
  /\bsupersaver\b/i,
  /\btravelgenio\b/i,
  /\btravel2be\b/i,
  /\bcity\.travel\b/i,
  /\bkupibilet\b/i,
  /\bonetwotrip\b/i,
  /\bbudgetair\b/i,
  /\bbravofly\b/i,
  /\blastminute\b/i,
  /\brumbo\b/i,
  /\bflightnetwork\b/i,
  /\bcheapoair\b/i,
  /\bpriceline\b/i,
  /\bexpedia\b/i,
  /\bjustfly\b/i,
  /\bmyholidays\b/i,
  /\bwingie\b/i,
];

function toYyMmDd(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  return `${clean.slice(2, 4)}${clean.slice(5, 7)}${clean.slice(8, 10)}`;
}

/** Link direto para resultados da Decolar Brasil (ida e volta ou só ida, em R$). */
export function buildDecolarUrl(input: {
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
}): string {
  const o = input.origin.trim().toUpperCase();
  const d = input.destination.trim().toUpperCase();
  const depart = input.departDate.slice(0, 10);
  const ret = input.returnDate?.slice(0, 10);
  if (ret) {
    return `https://www.decolar.com/shop/flights/results/roundtrip/${o}/${d}/${depart}/${ret}/1/0/0?from=SB&di=1`;
  }
  return `https://www.decolar.com/shop/flights/results/oneway/${o}/${d}/${depart}/1/0/0?from=SB&di=1`;
}

/** Link direto para o Skyscanner Brasil (.com.br, BRL, pt-BR, com suporte a cabine). */
export function buildSkyscannerBrUrl(input: {
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
  cabin?: Cabin | "any" | null;
}): string {
  const o = input.origin.trim().toLowerCase();
  const d = input.destination.trim().toLowerCase();
  const outDate = toYyMmDd(input.departDate);
  const retDate = input.returnDate ? toYyMmDd(input.returnDate) : null;
  const cabinClass = input.cabin && input.cabin !== "any" ? SKYSCANNER_CABIN[input.cabin] : "economy";
  const path = retDate ? `${o}/${d}/${outDate}/${retDate}/` : `${o}/${d}/${outDate}/`;
  const qs = new URLSearchParams({
    adultsv2: "1",
    cabinclass: cabinClass,
    rtn: retDate ? "1" : "0",
    currency: "BRL",
    locale: "pt-BR",
    market: "BR",
  });
  return `https://www.skyscanner.com.br/transporte/passagens-aereas/${path}?${qs.toString()}`;
}

/** A Copa aceita pesquisa com rota, datas e cabine, sem garantia da tarifa. */
export function buildAirlineDirectUrl(input: {
  carrier?: string | null;
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
  cabin?: Cabin | "any" | null;
}): BrazilianPartnerAction | null {
  const code = input.carrier?.trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{2}$/.test(code)) return null;
  const o = input.origin.trim().toUpperCase();
  const d = input.destination.trim().toUpperCase();
  const depart = input.departDate.slice(0, 10);
  const ret = input.returnDate?.slice(0, 10) ?? null;
  const cabin: Cabin = input.cabin && input.cabin !== "any" ? input.cabin : "economy";

  if (code === "CM" && (cabin === "economy" || cabin === "business")) {
    const qs = new URLSearchParams({
      roundtrip: ret ? "true" : "false",
      adults: "1",
      children: "0",
      infants: "0",
      sf: "br",
      langid: "pt",
      date1: depart,
      area1: o,
      area2: d,
      cabin,
    });
    if (ret) qs.set("date2", ret);
    return {
      url: `https://shopping.copaair.com/?${qs.toString()}`,
      kind: "search",
      label: "Pesquisar esta viagem",
      targetName: "Copa Airlines",
    };
  }

  return null;
}

export function isBrazilianBookingUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith("/api/voos/comprar?")) return true;
  const target = bookingDestination(rawUrl);
  return !!target && !["Aviasales", "Google Voos"].includes(target.seller);
}

/** Parceiros cujo link pode receber wrapper de afiliado (sites de cias aéreas nunca recebem). */
export type BookingAffiliateTarget = "skyscanner" | "decolar";

/** Classifica um link HTTPS de saída para a camada de afiliados (`affiliateLinks.ts`); `null` = manter intacto. */
export function bookingAffiliateTarget(rawUrl: string): BookingAffiliateTarget | null {
  const seller = bookingDestination(rawUrl)?.seller;
  return seller === "Skyscanner BR" ? "skyscanner" : seller === "Decolar" ? "decolar" : null;
}

export function resolveDirectPurchaseFallback(input: BrazilianBookingInput): BrazilianPartnerAction {
  const airlineDirect = buildAirlineDirectUrl({
    carrier: input.carrier,
    origin: input.origin,
    destination: input.destination,
    departDate: input.departDate,
    returnDate: input.returnDate,
    cabin: input.cabin,
  });
  if (airlineDirect) return airlineDirect;

  if (input.cabin && input.cabin !== "economy" && input.cabin !== "any") {
    return {
      url: buildSkyscannerBrUrl(input),
      kind: "search",
      label: "Pesquisar esta viagem",
      targetName: "Skyscanner BR",
    };
  }

  return {
    url: buildDecolarUrl(input),
    kind: "search",
    label: "Pesquisar esta viagem",
    targetName: "Decolar",
  };
}

export function resolveBrazilianPartnerAction(input: BrazilianBookingInput): BrazilianPartnerAction {
  const raw = input.rawUrl;
  if (raw?.startsWith("/api/voos/comprar?")) {
    const checkout = Boolean(new URLSearchParams(raw.split("?")[1]).get("token"));
    return { url: raw, kind: checkout ? "checkout" : "search",
      label: checkout ? "Comprar esta tarifa" : "Pesquisar esta viagem",
      targetName: input.carrierName || input.carrier || "parceiro" };
  }
  const target = bookingDestination(raw);
  if (raw && target) {
    const { url, seller } = target;
    const portal = !url.search && /^\/(?:br\/pt(?:\/home)?|pt-br)?\/?$/.test(url.pathname);
    if (seller === "Google Voos" && url.pathname === "/travel/clk/f" && url.search) {
      return { url: raw, targetName: seller, kind: "checkout", label: "Comprar esta tarifa" };
    }
    return { url: raw, targetName: seller, kind: portal ? "portal" : "search",
      label: portal ? "Abrir site oficial" : "Pesquisar esta viagem" };
  }
  return resolveDirectPurchaseFallback(input);
}

/** Encaminha pesquisas geradas ao servidor para aplicar o tracking sem enviá-lo ao cliente. */
export function bookingActionForDisplay(input: BrazilianBookingInput): BrazilianPartnerAction {
  const action = resolveBrazilianPartnerAction(input);
  if (action.url === input.rawUrl || !bookingAffiliateTarget(action.url)) return action;
  const params = new URLSearchParams({ de: input.origin, para: input.destination, ida: input.departDate });
  if (input.returnDate) params.set("volta", input.returnDate);
  if (input.carrier) params.set("cia", input.carrier);
  if (input.cabin && input.cabin !== "any") params.set("cabine", input.cabin);
  return { ...action, url: "/api/voos/comprar?" + params };
}

/** Remove nomes de OTAs estrangeiras dos metadados exibidos ao usuário brasileiro. */
export function sanitizeBrazilianSeller(seller: string | null | undefined): string | null {
  const trimmed = seller?.trim();
  if (!trimmed) return null;
  if (/^google\s+flights$/i.test(trimmed)) return "Google Voos";
  if (FOREIGN_SELLER_PATTERNS.some((pattern) => pattern.test(trimmed))) return null;
  return trimmed;
}
