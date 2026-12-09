import { airport } from "../airportsDb";

/** Principais hubs com coleta contínua de ofertas no Neon (`LIVE_CASH_ROUTES`). */
export const PRIMARY_MONITORED_HUBS = ["GRU", "GIG", "CNF", "BSB", "REC"] as const;

/** Aeroportos brasileiros relevantes para detecção de localidade aproximada. */
export const BRAZIL_GEO_AIRPORTS = [
  "GRU", "GIG", "CNF", "BSB", "REC",
  "VIX", "SSA", "FOR", "POA", "CWB", "FLN", "BEL", "MAO", "GYN", "NAT", "MCZ", "CGB",
] as const;

const UF_DEFAULT_AIRPORT: Record<string, { airport: string; fallbackHub: string }> = {
  SP: { airport: "GRU", fallbackHub: "GRU" },
  RJ: { airport: "GIG", fallbackHub: "GIG" },
  MG: { airport: "CNF", fallbackHub: "CNF" },
  ES: { airport: "VIX", fallbackHub: "GIG" },
  DF: { airport: "BSB", fallbackHub: "BSB" },
  GO: { airport: "GYN", fallbackHub: "BSB" },
  TO: { airport: "BSB", fallbackHub: "BSB" },
  MT: { airport: "CGB", fallbackHub: "BSB" },
  MS: { airport: "GRU", fallbackHub: "GRU" },
  PR: { airport: "CWB", fallbackHub: "GRU" },
  SC: { airport: "FLN", fallbackHub: "GRU" },
  RS: { airport: "POA", fallbackHub: "GRU" },
  BA: { airport: "SSA", fallbackHub: "REC" },
  SE: { airport: "SSA", fallbackHub: "REC" },
  PE: { airport: "REC", fallbackHub: "REC" },
  PB: { airport: "REC", fallbackHub: "REC" },
  AL: { airport: "MCZ", fallbackHub: "REC" },
  RN: { airport: "NAT", fallbackHub: "REC" },
  CE: { airport: "FOR", fallbackHub: "REC" },
  PI: { airport: "FOR", fallbackHub: "REC" },
  MA: { airport: "FOR", fallbackHub: "REC" },
  PA: { airport: "BEL", fallbackHub: "BSB" },
  AP: { airport: "BEL", fallbackHub: "BSB" },
  AM: { airport: "MAO", fallbackHub: "BSB" },
  RR: { airport: "MAO", fallbackHub: "BSB" },
  RO: { airport: "CGB", fallbackHub: "BSB" },
  AC: { airport: "CGB", fallbackHub: "BSB" },
};

const EARTH_RADIUS_KM = 6371;
const MAX_BRAZIL_DISTANCE_KM = 1600;

export interface GeoOriginResult {
  /** Aeroporto brasileiro mais próximo da localidade aproximada, ou null se fora do BR / indisponível. */
  airport: string | null;
  /** Hub principal monitorado mais próximo (para complementar caso o aeroporto regional tenha poucas ofertas). */
  fallbackHub: string | null;
  /** Nome da cidade do aeroporto detectado (para exibição discreta). */
  city: string | null;
  /** Origem do sinal usado (apenas diagnóstico, sem expor IP). */
  source: "coords" | "region" | "none";
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function nearestFromList(lat: number, lon: number, codes: readonly string[]): { code: string; km: number } | null {
  let best: { code: string; km: number } | null = null;
  for (const code of codes) {
    const info = airport(code);
    if (!info) continue;
    const km = haversineKm(lat, lon, info.lat, info.lon);
    if (!best || km < best.km) best = { code: info.iata, km };
  }
  return best;
}

function readHeader(headers: Headers | Record<string, string | undefined>, name: string): string | null {
  if (headers instanceof Headers) return headers.get(name)?.trim() || null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v?.trim()) return v.trim();
  }
  return null;
}

function parseCoord(raw: string | null, min: number, max: number): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) return null;
  return value;
}

/**
 * Infere o aeroporto de saída brasileiro mais próximo a partir dos cabeçalhos de borda
 * da Vercel (`x-vercel-ip-*`), sem pedir permissão GPS ao usuário e sem armazenar IP.
 */
export function resolveOriginFromHeaders(headers: Headers | Record<string, string | undefined>): GeoOriginResult {
  const country = (readHeader(headers, "x-vercel-ip-country") ?? readHeader(headers, "cf-ipcountry"))?.toUpperCase() ?? null;
  if (country && country !== "BR") {
    return { airport: null, fallbackHub: null, city: null, source: "none" };
  }

  const lat = parseCoord(
    readHeader(headers, "x-vercel-ip-latitude") ?? readHeader(headers, "cf-iplatitude"),
    -90,
    90,
  );
  const lon = parseCoord(
    readHeader(headers, "x-vercel-ip-longitude") ?? readHeader(headers, "cf-iplongitude"),
    -180,
    180,
  );

  if (lat !== null && lon !== null) {
    const nearest = nearestFromList(lat, lon, BRAZIL_GEO_AIRPORTS);
    const hub = nearestFromList(lat, lon, PRIMARY_MONITORED_HUBS);
    if (nearest && nearest.km <= MAX_BRAZIL_DISTANCE_KM) {
      return {
        airport: nearest.code,
        fallbackHub: hub?.code ?? "GRU",
        city: airport(nearest.code)?.city ?? null,
        source: "coords",
      };
    }
    return { airport: null, fallbackHub: null, city: null, source: "none" };
  }

  const region = readHeader(headers, "x-vercel-ip-country-region")?.toUpperCase();
  if (region && Object.hasOwn(UF_DEFAULT_AIRPORT, region)) {
    const mapped = UF_DEFAULT_AIRPORT[region];
    return {
      airport: mapped.airport,
      fallbackHub: mapped.fallbackHub,
      city: airport(mapped.airport)?.city ?? null,
      source: "region",
    };
  }

  return { airport: null, fallbackHub: null, city: null, source: "none" };
}
