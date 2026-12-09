import { airport, METRO_AREAS } from "../airportsDb";
import type { AwardRegion } from "../contracts";

const EARTH_RADIUS_MILES = 3958.7613;

const SOUTH_AMERICA = new Set([
  "AR", "BO", "BR", "CL", "CO", "EC", "FK", "GF", "GY", "PE", "PY", "SR", "UY", "VE",
]);

const NORTH_AMERICA = new Set(["US", "CA", "MX"]);

const CENTRAL_AMERICA_CARIBBEAN = new Set([
  "AG", "AI", "AW", "BB", "BL", "BM", "BQ", "BS", "BZ", "CR", "CU", "CW", "DM", "DO",
  "GD", "GP", "GT", "HN", "HT", "JM", "KN", "KY", "LC", "MF", "MQ", "MS", "NI", "PA",
  "PR", "SV", "SX", "TC", "TT", "VC", "VG", "VI",
]);

const EUROPE = new Set([
  "AD", "AL", "AT", "BA", "BE", "BG", "BY", "CH", "CY", "CZ", "DE", "DK", "EE", "ES",
  "FI", "FO", "FR", "GB", "GI", "GR", "HR", "HU", "IE", "IS", "IT", "LI", "LT", "LU",
  "LV", "MC", "MD", "ME", "MK", "MT", "NL", "NO", "PL", "PT", "RO", "RS", "SE", "SI",
  "SK", "SM", "TR", "UA", "VA", "XK",
]);

const AFRICA_MIDDLE_EAST = new Set([
  "AE", "AO", "BF", "BH", "BI", "BJ", "BW", "CD", "CF", "CG", "CI", "CM", "CV", "DJ",
  "DZ", "EG", "EH", "ER", "ET", "GA", "GH", "GM", "GN", "GQ", "GW", "IL", "IQ", "IR",
  "JO", "KE", "KM", "KW", "LB", "LR", "LS", "LY", "MA", "MG", "ML", "MR", "MU", "MW",
  "MZ", "NA", "NE", "NG", "OM", "PS", "QA", "RE", "RW", "SA", "SC", "SD", "SL", "SN",
  "SO", "SS", "ST", "SY", "SZ", "TD", "TG", "TN", "TZ", "UG", "YE", "YT", "ZA", "ZM", "ZW",
]);

const ASIA_OCEANIA = new Set([
  "AF", "AM", "AU", "AZ", "BD", "BN", "BT", "CN", "FJ", "FM", "GE", "GU", "HK", "ID",
  "IN", "JP", "KG", "KH", "KI", "KP", "KR", "KZ", "LA", "LK", "MH", "MM", "MN", "MO",
  "MP", "MV", "MY", "NC", "NP", "NR", "NZ", "PF", "PG", "PH", "PK", "PW", "SB", "SG",
  "TH", "TJ", "TL", "TM", "TO", "TV", "TW", "UZ", "VN", "VU", "WS",
]);

export function resolvePlaceAirports(code: string): string[] {
  const upper = code.trim().toUpperCase();
  const metro = METRO_AREAS[upper];
  return metro ? metro.airports : [upper];
}

export function primaryAirportForPlace(code: string): string {
  return resolvePlaceAirports(code)[0] ?? code.trim().toUpperCase();
}

export function awardRegionForCountry(isoCountry?: string | null): AwardRegion {
  if (!isoCountry) return "other";
  const c = isoCountry.trim().toUpperCase();
  if (SOUTH_AMERICA.has(c)) return "south_america";
  if (NORTH_AMERICA.has(c)) return "north_america";
  if (CENTRAL_AMERICA_CARIBBEAN.has(c)) return "central_america_caribbean";
  if (EUROPE.has(c)) return "europe";
  if (AFRICA_MIDDLE_EAST.has(c)) return "africa_middle_east";
  if (ASIA_OCEANIA.has(c)) return "asia_oceania";
  return "other";
}

export function awardRegionForIata(code: string): AwardRegion {
  const primary = primaryAirportForPlace(code);
  const info = airport(primary);
  if (info) return awardRegionForCountry(info.country);
  const metro = METRO_AREAS[code.trim().toUpperCase()];
  return awardRegionForCountry(metro?.country);
}

/**
 * Great-circle distance in statute miles between two IATA/metro codes using OurAirports coordinates.
 */
export function greatCircleMiles(originCode: string, destinationCode: string): number | null {
  const a = airport(primaryAirportForPlace(originCode));
  const b = airport(primaryAirportForPlace(destinationCode));
  if (!a || !b || a.iata === b.iata) return null;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  const miles = 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.max(1, Math.round(miles));
}
