import type { Cabin } from "../types";

export interface BrazilianBookingInput {
  rawUrl?: string | null;
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
  cabin?: Cabin | "any" | null;
}

export interface BrazilianPartnerAction {
  url: string;
  label: string;
}

const SKYSCANNER_CABIN: Record<Cabin, string> = {
  economy: "economy",
  premium_economy: "premiumeconomy",
  business: "business",
  first: "first",
};

const FOREIGN_SELLER_PATTERNS = [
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

function normalizeGoogleFlightsBrazil(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    const isGoogleFlights =
      (host === "www.google.com" || host === "google.com" || host === "www.google.com.br" || host === "google.com.br") &&
      parsed.pathname.startsWith("/travel/flights");
    if (!isGoogleFlights) return null;
    parsed.searchParams.set("hl", "pt-BR");
    parsed.searchParams.set("gl", "BR");
    parsed.searchParams.set("curr", "BRL");
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Verifica se a URL pertence a um site brasileiro ou portal oficialmente localizado para o Brasil (pt-BR / BRL). */
export function isBrazilianBookingUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();

    if (host.endsWith(".com.br")) return true;
    if (host === "decolar.com" || host === "www.decolar.com") return true;
    if ((host === "latamairlines.com" || host === "www.latamairlines.com") && path.startsWith("/br/pt")) return true;
    if ((host === "latampass.latam.com") && path.startsWith("/pt_br")) return true;
    if ((host === "flytap.com" || host === "www.flytap.com") && path.startsWith("/pt-br")) return true;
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

/**
 * Garante que todo redirecionamento de compra em dinheiro leve o viajante exclusivamente
 * para sites do Brasil (Decolar, Skyscanner Brasil, Google Voos BR ou cias brasileiras).
 */
export function resolveBrazilianPartnerAction(input: BrazilianBookingInput): BrazilianPartnerAction {
  if (input.rawUrl) {
    const googleBr = normalizeGoogleFlightsBrazil(input.rawUrl);
    if (googleBr) return { url: googleBr, label: "Ver no Google Voos" };
    if (isBrazilianBookingUrl(input.rawUrl)) {
      const host = new URL(input.rawUrl).hostname.toLowerCase();
      if (host.includes("decolar.com")) return { url: input.rawUrl, label: "Ver na Decolar" };
      if (host.includes("skyscanner.com.br")) return { url: input.rawUrl, label: "Ver no Skyscanner BR" };
      return { url: input.rawUrl, label: "Ver no site brasileiro" };
    }
  }

  // Cabines premium/executiva/primeira: Skyscanner Brasil (.com.br) aceita cabinclass direto na URL.
  if (input.cabin && input.cabin !== "economy" && input.cabin !== "any") {
    return {
      url: buildSkyscannerBrUrl(input),
      label: "Ver no Skyscanner BR",
    };
  }

  // Econômica / padrão: Decolar Brasil com rota e datas preenchidas em R$.
  return {
    url: buildDecolarUrl(input),
    label: "Ver na Decolar",
  };
}

/** Remove nomes de OTAs estrangeiras dos metadados exibidos ao usuário brasileiro. */
export function sanitizeBrazilianSeller(seller: string | null | undefined): string | null {
  const trimmed = seller?.trim();
  if (!trimmed) return null;
  if (/^google\s+flights$/i.test(trimmed)) return "Google Voos";
  if (FOREIGN_SELLER_PATTERNS.some((pattern) => pattern.test(trimmed))) return null;
  return trimmed;
}
