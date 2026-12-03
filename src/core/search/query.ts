import type { Cabin } from "../types";
import type { FlightQuery } from "./flights";

// Validação da busca (vem da URL). Sem dependências de servidor: usada também no navegador.

const IATA = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CABINS: (Cabin | "any")[] = ["any", "economy", "premium_economy", "business", "first"];
const MAX_HORIZON_DAYS = 370;

/** Verifica se `AAAA-MM-DD` é uma data civil real no calendário gregoriano (rejeita 2027-02-30, etc.). */
export function isValidCivilDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Verifica se a data civil existe e está dentro do horizonte comprável (hoje até +370 dias). */
export function isBookableCivilDate(value: string, today: Date = new Date()): boolean {
  if (!isValidCivilDate(value)) return false;
  const todayIso = today.toISOString().slice(0, 10);
  if (value < todayIso) return false;
  const maxDate = new Date(Date.parse(`${todayIso}T12:00:00Z`) + MAX_HORIZON_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return value <= maxDate;
}

export function parseFlightQuery(
  p: URLSearchParams,
  today: Date = new Date(),
): { ok: true; query: FlightQuery } | { ok: false; error: string } {
  const origin = (p.get("de") ?? "").trim().toUpperCase();
  const destination = (p.get("para") ?? "").trim().toUpperCase();
  if (!IATA.test(origin) || !IATA.test(destination)) return { ok: false, error: "Informe origem e destino." };
  if (origin === destination) return { ok: false, error: "Origem e destino devem ser diferentes." };
  const departDate = (p.get("ida") ?? "").trim();
  if (!isValidCivilDate(departDate)) return { ok: false, error: "Data de ida inválida." };
  if (!isBookableCivilDate(departDate, today)) {
    return { ok: false, error: "Escolha uma data de ida entre hoje e os próximos 12 meses." };
  }
  const returnDate = (p.get("volta") ?? "").trim() || null;
  if (returnDate) {
    if (!isValidCivilDate(returnDate) || !isBookableCivilDate(returnDate, today)) {
      return { ok: false, error: "Data de volta inválida." };
    }
    if (returnDate < departDate) return { ok: false, error: "A volta deve ser depois da ida." };
  }
  const cabin = (p.get("cabine") ?? "any") as Cabin | "any";
  return { ok: true, query: { origin, destination, departDate, returnDate, cabin: CABINS.includes(cabin) ? cabin : "any" } };
}
