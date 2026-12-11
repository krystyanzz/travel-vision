import { airlineName } from "../partners/partners";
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

const LATAM_CABIN: Record<Cabin, string> = {
  economy: "Economy",
  premium_economy: "PremiumEconomy",
  business: "Business",
  first: "Business",
};

const COPA_CABIN: Record<Cabin, string> = {
  economy: "economy",
  premium_economy: "economy",
  business: "business",
  first: "business",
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

function toMmDdYyyy(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  return `${clean.slice(5, 7)}/${clean.slice(8, 10)}/${clean.slice(0, 4)}`;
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

/**
 * Link direto de compra no site da companhia aérea (em português/BRL), já com
 * origem, destino, datas e cabine preenchidos — evita mandar o usuário para uma lista genérica.
 */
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

  if (code === "LA" || code === "JJ") {
    const qs = new URLSearchParams({
      origin: o,
      destination: d,
      outbound: `${depart}T12:00:00.000Z`,
      adt: "1",
      chd: "0",
      inf: "0",
      trip: ret ? "RT" : "OW",
      cabin: LATAM_CABIN[cabin],
      redemption: "false",
    });
    if (ret) qs.set("inbound", `${ret}T12:00:00.000Z`);
    return {
      url: `https://www.latamairlines.com/br/pt/ofertas-voos?${qs.toString()}`,
      label: "Comprar na LATAM",
      targetName: "LATAM",
    };
  }

  if (code === "G3") {
    const qs = new URLSearchParams({
      from: o,
      to: d,
      departureDate: depart,
      numAdults: "1",
      numChildren: "0",
      numInfants: "0",
    });
    if (ret) qs.set("returnDate", ret);
    return {
      url: `https://www.voegol.com.br/itineraries?${qs.toString()}`,
      label: "Comprar na GOL",
      targetName: "GOL",
    };
  }

  if (code === "AD") {
    const qs = new URLSearchParams({
      "c[0].ds": o,
      "c[0].std": toMmDdYyyy(depart),
      "c[0].as": d,
      "p[0].t": "ADT",
      "p[0].c": "1",
      "p[0].cp": "false",
      cc: "BRL",
    });
    if (ret) {
      qs.set("c[1].ds", d);
      qs.set("c[1].std", toMmDdYyyy(ret));
      qs.set("c[1].as", o);
    }
    return {
      url: `https://www.voeazul.com.br/br/pt/home/selecao-voo?${qs.toString()}`,
      label: "Comprar na Azul",
      targetName: "Azul",
    };
  }

  if (code === "CM") {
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
      cabin: COPA_CABIN[cabin],
    });
    if (ret) qs.set("date2", ret);
    return {
      url: `https://shopping.copaair.com/?${qs.toString()}`,
      label: "Comprar na Copa Airlines",
      targetName: "Copa Airlines",
    };
  }

  if (code === "TP") {
    const qs = new URLSearchParams({
      origin: o,
      destination: d,
      departureDate: depart,
      adt: "1",
      market: "BR",
      language: "pt",
    });
    if (ret) qs.set("returnDate", ret);
    return {
      url: `https://booking.flytap.com/booking?${qs.toString()}`,
      label: "Comprar na TAP",
      targetName: "TAP",
    };
  }

  return null;
}

/** Verifica se a URL pertence a um site brasileiro ou portal oficialmente localizado para o Brasil (pt-BR / BRL). */
export function isBrazilianBookingUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith("/api/voos/comprar?")) return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    if (host.endsWith(".com.br")) return true;
    if (host === "decolar.com" || host === "www.decolar.com") return true;
    if ((host === "latamairlines.com" || host === "www.latamairlines.com") && path.startsWith("/br/pt")) return true;
    if (host === "latampass.latam.com" && path.startsWith("/pt_br")) return true;
    if (host === "booking.flytap.com" && parsed.searchParams.get("market")?.toUpperCase() === "BR") return true;
    if ((host === "flytap.com" || host === "www.flytap.com") && path.startsWith("/pt-br")) return true;
    if (host === "shopping.copaair.com" && parsed.searchParams.get("sf")?.toLowerCase() === "br") return true;
    if (
      (host === "www.google.com" || host === "google.com" || host === "www.google.com.br" || host === "google.com.br") &&
      path.startsWith("/travel/flights")
    ) {
      return (
        parsed.searchParams.get("gl")?.toUpperCase() === "BR" &&
        parsed.searchParams.get("curr")?.toUpperCase() === "BRL" &&
        (parsed.searchParams.get("hl")?.toLowerCase().startsWith("pt") ?? false)
      );
    }
    return false;
  } catch {
    return false;
  }
}

/** Parceiros cujo link pode receber wrapper de afiliado (sites de cias aéreas nunca recebem). */
export type BookingAffiliateTarget = "skyscanner" | "decolar";

/** Classifica um link HTTPS de saída para a camada de afiliados (`affiliateLinks.ts`); `null` = manter intacto. */
export function bookingAffiliateTarget(rawUrl: string): BookingAffiliateTarget | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host === "skyscanner.com.br" || host === "www.skyscanner.com.br") return "skyscanner";
    if (host === "decolar.com" || host === "www.decolar.com") return "decolar";
    return null;
  } catch {
    return null;
  }
}

function isGoogleFlightsSearchUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      (host === "www.google.com" || host === "google.com" || host === "www.google.com.br" || host === "google.com.br") &&
      parsed.pathname.startsWith("/travel/flights")
    );
  } catch {
    return false;
  }
}

function cleanCarrierLabel(carrier?: string | null, carrierName?: string | null): string | null {
  if (carrierName?.trim()) return carrierName.trim();
  const code = carrier?.trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{2}$/.test(code)) return null;
  const resolved = airlineName(code);
  return resolved !== code ? resolved : null;
}

/**
 * Fallback direto para compra quando não há token de checkout instantâneo (ou se o token expirar):
 * prioriza o site oficial da companhia aérea em PT-BR/BRL, depois Decolar Brasil / Skyscanner BR.
 */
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
      label: "Comprar no Skyscanner BR",
      targetName: "Skyscanner BR",
    };
  }

  return {
    url: buildDecolarUrl(input),
    label: "Comprar na Decolar",
    targetName: "Decolar",
  };
}

/**
 * Garante que todo botão de compra leve o viajante direto à compra da passagem
 * (checkout direto da tarifa via `/api/voos/comprar`, site da companhia aérea em PT-BR/BRL,
 * ou Decolar / Skyscanner Brasil) — nunca para uma lista genérica do Google Flights ou OTA gringa.
 */
export function resolveBrazilianPartnerAction(input: BrazilianBookingInput): BrazilianPartnerAction {
  const carrierLabel = cleanCarrierLabel(input.carrier, input.carrierName);

  if (input.rawUrl?.startsWith("/api/voos/comprar?")) {
    return {
      url: input.rawUrl,
      label: carrierLabel ? `Comprar na ${carrierLabel}` : "Comprar passagem",
      targetName: carrierLabel ?? "passagem",
    };
  }

  if (input.rawUrl && !isGoogleFlightsSearchUrl(input.rawUrl) && isBrazilianBookingUrl(input.rawUrl)) {
    const host = new URL(input.rawUrl).hostname.toLowerCase();
    if (host.includes("decolar.com")) return { url: input.rawUrl, label: "Comprar na Decolar", targetName: "Decolar" };
    if (host.includes("skyscanner.com.br")) return { url: input.rawUrl, label: "Comprar no Skyscanner BR", targetName: "Skyscanner BR" };
    if (host.includes("latamairlines.com")) return { url: input.rawUrl, label: "Comprar na LATAM", targetName: "LATAM" };
    if (host.includes("voegol.com.br")) return { url: input.rawUrl, label: "Comprar na GOL", targetName: "GOL" };
    if (host.includes("voeazul.com.br")) return { url: input.rawUrl, label: "Comprar na Azul", targetName: "Azul" };
    if (host.includes("copaair.com")) return { url: input.rawUrl, label: "Comprar na Copa Airlines", targetName: "Copa Airlines" };
    if (host.includes("flytap.com")) return { url: input.rawUrl, label: "Comprar na TAP", targetName: "TAP" };
    return {
      url: input.rawUrl,
      label: carrierLabel ? `Comprar na ${carrierLabel}` : "Comprar passagem",
      targetName: carrierLabel ?? "site brasileiro",
    };
  }

  return resolveDirectPurchaseFallback(input);
}

/** Remove nomes de OTAs estrangeiras dos metadados exibidos ao usuário brasileiro. */
export function sanitizeBrazilianSeller(seller: string | null | undefined): string | null {
  const trimmed = seller?.trim();
  if (!trimmed) return null;
  if (/^google\s+flights$/i.test(trimmed)) return "Google Voos";
  if (FOREIGN_SELLER_PATTERNS.some((pattern) => pattern.test(trimmed))) return null;
  return trimmed;
}
