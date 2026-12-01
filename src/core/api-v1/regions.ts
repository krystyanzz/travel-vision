import { airport, METRO_AREAS } from "../airportsDb";

/**
 * Regiões e grupos de hubs para busca multi-aeroporto,
 * otimizados para buscas a partir do Brasil (ex.: SAO -> EUR, BRA -> USA).
 */
export const LOCATION_GROUPS: Record<string, readonly string[]> = {
  BRA: ["GRU", "GIG", "BSB", "CNF", "VCP", "POA", "REC", "FOR", "SSA", "CWB"],
  EUR: ["LIS", "MAD", "CDG", "LHR", "FCO", "AMS", "FRA", "BCN", "MUC", "ZRH"],
  EUROPA: ["LIS", "MAD", "CDG", "LHR", "FCO", "AMS", "FRA", "BCN", "MUC", "ZRH"],
  USA: ["MIA", "MCO", "JFK", "EWR", "ORD", "ATL", "LAX", "SFO", "BOS", "IAH"],
  EUA: ["MIA", "MCO", "JFK", "EWR", "ORD", "ATL", "LAX", "SFO", "BOS", "IAH"],
  SUL: ["EZE", "AEP", "SCL", "MVD", "BOG", "LIM", "ASU"],
  NORDESTE: ["REC", "FOR", "SSA", "NAT", "MCZ", "JPA", "AJU", "SLZ"],
  CAR: ["CUN", "PUJ", "AUA", "CUR", "SXM", "PTY"],
  ASIA: ["NRT", "HND", "ICN", "SIN", "BKK", "HKG", "TPE"],
  ME: ["DXB", "DOH", "AUH", "IST"],
};

const IATA_RE = /^[A-Z]{3}$/;

export function isSupportedLocationToken(token: string): boolean {
  const upper = token.trim().toUpperCase();
  if (!upper) return false;
  if (Object.hasOwn(LOCATION_GROUPS, upper)) return true;
  if (Object.hasOwn(METRO_AREAS, upper)) return true;
  return IATA_RE.test(upper) && airport(upper) !== undefined;
}

/** Expande códigos de região (EUR/USA/BRA), metros (SAO/RIO/NYC) e IATAs em lista única de aeroportos válidos. */
export function expandLocations(tokens: readonly string[], max = 20): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tokens) {
    const upper = raw.trim().toUpperCase();
    if (!upper) continue;
    const expanded = Object.hasOwn(LOCATION_GROUPS, upper)
      ? LOCATION_GROUPS[upper]
      : Object.hasOwn(METRO_AREAS, upper)
        ? METRO_AREAS[upper].airports
        : IATA_RE.test(upper) && airport(upper) !== undefined
          ? [upper]
          : [];
    for (const code of expanded) {
      if (seen.has(code)) continue;
      seen.add(code);
      out.push(code);
      if (out.length >= max) return out;
    }
  }
  return out;
}
