const MAX_WRAPPED_LENGTH = 8192;
/** Hostname DNS válido (sem IP literal, sem `localhost`, com TLD alfabético). */
const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Sufixos de redes internas/privadas ou reservados (RFC 6761/6762/8375 e convenções corporativas), nunca públicos. */
const INTERNAL_SUFFIXES = new Set([
  "local", "localhost", "localdomain", "internal", "intranet", "private", "lan", "home", "corp", "arpa",
  "test", "invalid", "example", "onion", "home.arpa",
]);

function isInternalHostname(hostname: string): boolean {
  const labels = hostname.split(".");
  return INTERNAL_SUFFIXES.has(labels.at(-1) ?? "") || INTERNAL_SUFFIXES.has(labels.slice(-2).join("."));
}

/** Valida uma URL absoluta estritamente `https:` em host público, sem credenciais nem porta customizada. */
export function parseStrictHttpsUrl(raw: string | null | undefined): URL | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > MAX_WRAPPED_LENGTH || /[\s\u0000-\u001f\u007f\\]/.test(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) return null;
  if (!value.toLowerCase().startsWith("https://")) return null;
  if (!HOSTNAME.test(parsed.hostname) || isInternalHostname(parsed.hostname)) return null;
  return parsed;
}

// Only explicitly reviewed Brazilian/direct booking hosts. Foreign OTAs (Aviasales, Trip.com, Kiwi, etc.)
// and generic Google Flights search lists are excluded so travelers always land on BR checkout/search.
const sellers = new Map<string, string>([
  ["voeazul.com.br", "Azul"], ["voegol.com.br", "GOL"], ["latamairlines.com", "LATAM"],
  ["flytap.com", "TAP"], ["booking.flytap.com", "TAP"], ["shopping.copaair.com", "Copa Airlines"],
  ["decolar.com", "Decolar"], ["skyscanner.com.br", "Skyscanner BR"],
  ["google.com", "Google Voos"], ["google.com.br", "Google Voos"],
  ["aerolineas.com.ar", "Aerolíneas Argentinas"], ["ethiopianairlines.com", "Ethiopian Airlines"],
  ["skyairline.com", "SKY Airline"],
]);

export function bookingDestination(raw?: string | null) {
  const url = parseStrictHttpsUrl(raw);
  if (!url) return null;
  const seller = sellers.get(url.hostname.replace(/^www\./, ""));
  if (!seller) return null;
  const path = url.pathname.toLowerCase().replace(/\/+$/, "");
  if (seller === "Google Voos" && path !== "/travel/clk/f") return null;
  if ((seller === "Azul" && path === "/br/pt/home/selecao-voo") ||
      (seller === "GOL" && path === "/itineraries") ||
      (seller === "LATAM" && path === "/br/pt/ofertas-voos") ||
      (seller === "TAP" && path === "/booking")) return null;
  return { seller, url };
}
