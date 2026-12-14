import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { METRO_AREAS } from "../../airportsDb";
import { runtimeCacheDir } from "../../runtimePaths";
import { buildDirectCheckoutPath, type SerpBookingOption } from "../../search/bookingCheckout";
import { SourceUnavailableError, type FareObservation, type Robot, type RobotContext, type RobotOutput } from "../types";
import type { Cabin } from "../../types";

// Preços do Google Flights pela SerpAPI (API paga que entrega os resultados do
// Google em JSON). Consulta só ida, por data exata, e só quando alguém busca:
// o plano grátis tem 250 consultas/mês. Cada resposta fica 12 h em cache e há
// teto diário de consultas, gravado em disco.

const API = "https://serpapi.com/search.json";
const CACHE_TTL = 12 * 3_600_000;

interface Airport {
  id?: string;
  time?: string; // "2026-12-01 13:00", horário local do aeroporto
}
interface Segment {
  departure_airport?: Airport;
  arrival_airport?: Airport;
  airline?: string;
  flight_number?: string; // "LA 8084"
  travel_class?: string;
}
interface Itinerary {
  flights?: Segment[];
  total_duration?: number;
  price?: number;
  booking_token?: string;
}
export interface SerpResponse {
  best_flights?: Itinerary[];
  other_flights?: Itinerary[];
  booking_options?: SerpBookingOption[];
  search_metadata?: { google_flights_url?: string; status?: string };
  error?: string;
}

const CABIN: Record<string, Cabin> = { economy: "economy", "premium economy": "premium_economy", business: "business", first: "first" };
const localIso = (t?: string) => (t && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) ? `${t.replace(" ", "T")}:00` : null);

export function parseSerpGoogle(body: SerpResponse, observedAt: string): FareObservation[] {
  const link = body.search_metadata?.google_flights_url ?? null;
  return [...(body.best_flights ?? []), ...(body.other_flights ?? [])].flatMap((it) => {
    const segs = it.flights ?? [];
    const first = segs[0];
    const last = segs[segs.length - 1];
    const departAt = localIso(first?.departure_airport?.time);
    if (typeof it.price !== "number" || !first?.departure_airport?.id || !last?.arrival_airport?.id || !departAt) return [];
    const numbers = segs.map((s) => (s.flight_number ?? "").replace(/\s+/g, "")).filter(Boolean);
    const origin = first.departure_airport.id.toUpperCase();
    const destination = last.arrival_airport.id.toUpperCase();
    const departDate = departAt.slice(0, 10);
    const carrier = first.flight_number?.split(/\s+/)[0] ?? null;
    const cabin = CABIN[(first.travel_class ?? "economy").toLowerCase()] ?? "economy";
    const deepLink = it.booking_token
      ? buildDirectCheckoutPath({ bookingToken: it.booking_token, origin, destination, departDate, carrier, cabin })
      : link;
    return [{
      kind: "cash" as const,
      origin,
      destination,
      departDate,
      departAt,
      arriveAt: localIso(last.arrival_airport.time),
      returnDate: null,
      carrier,
      flightNumbers: numbers.length ? numbers.join("+") : null,
      stops: segs.length - 1,
      durationMin: it.total_duration ?? null,
      cabin,
      program: null,
      cashAmount: it.price,
      cashCurrency: "BRL",
      miles: null,
      taxesAmount: null, // preço total exibido pelo Google
      taxesCurrency: null,
      seats: null,
      availability: "nao_confirmada" as const,
      deepLink,
      seller: "Google Flights",
      observedAt,
    }];
  });
}

const cacheDir = () => runtimeCacheDir("serpapi");
export const serpCacheDir = cacheDir;
const today = () => new Date().toISOString().slice(0, 10);

/** Serializa reservas locais em disco para eliminar race condition em chamadas concorrentes. */
let localReserveQueue: Promise<unknown> = Promise.resolve();

/** Reserva uma consulta do dia ou recusa (compartilhada via PostgreSQL em produção, com lock local em dev). */
export async function serpReserve(): Promise<boolean> {
  return reserve();
}

async function reserve(): Promise<boolean> {
  const cap = Number(process.env.SERPAPI_DAILY_CALLS ?? 8);
  if (!Number.isFinite(cap) || cap <= 0) return false;

  // Em produção com PostgreSQL, usa a tabela atômica `monitoring_provider_budget` (SELECT ... FOR UPDATE)
  // compartilhada entre todas as instâncias serverless e o adaptador v2 (`google_flights_serpapi`).
  if (process.env.DATABASE_WORKER_URL || process.env.DATABASE_URL) {
    try {
      const { monitoringRuntime } = await import("../../db/runtime");
      const runtime = await monitoringRuntime();
      if (runtime.repo.budget) {
        const blocked = await runtime.repo.budget.take("google_flights_serpapi", new Date(), 0, cap, 60);
        return blocked === null;
      }
    } catch {
      // Em falha transitória de conexão, cai para o lock local sem derrubar o processo.
    }
  }

  const runLocal = async (): Promise<boolean> => {
    const file = path.join(cacheDir(), "budget.json");
    let b = { day: today(), calls: 0 };
    try {
      const saved = JSON.parse(await readFile(file, "utf8"));
      if (saved.day === b.day && typeof saved.calls === "number") b = saved;
    } catch {}
    if (b.calls >= cap) return false;
    b.calls++;
    await mkdir(cacheDir(), { recursive: true });
    await writeFile(file, JSON.stringify(b));
    return true;
  };

  const next = localReserveQueue.then(runLocal, runLocal);
  localReserveQueue = next.then(() => undefined, () => undefined);
  return next;
}

const ids = (code: string) => (METRO_AREAS[code]?.airports ?? [code]).join(",");
export const serpAirportIds = ids;

async function collect(origin: string, destination: string, dates: string[], ctx: RobotContext): Promise<RobotOutput> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) throw new SourceUnavailableError("serpapi-google", "SERPAPI_API_KEY não configurada", false);
  const fares: FareObservation[] = [];
  const itemErrors: { target: string; message: string }[] = [];
  let calls = 0;
  let partial = false;
  for (const date of dates) {
    if (ctx.signal.aborted) break;
    const target = `${origin}-${destination} ${date}`;
    const file = path.join(cacheDir(), `${origin}-${destination}-${date}.json`);
    let body: SerpResponse | null = null;
    let observedAt = new Date().toISOString();
    try {
      const hit = JSON.parse(await readFile(file, "utf8")) as { at: number; body: SerpResponse };
      if (Date.now() - hit.at < CACHE_TTL) {
        body = hit.body;
        observedAt = new Date(hit.at).toISOString();
      }
    } catch {}
    if (!body) {
      if (!(await reserve())) {
        partial = true; // teto do dia: o resto fica para amanhã
        ctx.log(`${target}: teto diário de consultas atingido`);
        break;
      }
      const qs = new URLSearchParams({
        engine: "google_flights",
        departure_id: ids(origin),
        arrival_id: ids(destination),
        outbound_date: date,
        type: "2",
        currency: "BRL",
        hl: "pt-br",
        gl: "br",
        api_key: key,
      });
      calls++;
      try {
        const res = await fetch(`${API}?${qs}`, { signal: ctx.signal });
        const json = (await res.json().catch(() => ({}))) as SerpResponse;
        if (res.status === 401) throw new SourceUnavailableError("serpapi-google", "Chave da SerpAPI recusada (HTTP 401)", false);
        if (res.status === 429) throw new SourceUnavailableError("serpapi-google", "Cota da SerpAPI esgotada (HTTP 429)", false);
        // "sem resultados" é resposta válida (rota sem voo nesse dia), não erro da fonte
        if (json.error && !/no results/i.test(json.error) && !/hasn't returned any results/i.test(json.error)) throw new Error(json.error);
        if (!res.ok && !json.error) throw new Error(`HTTP ${res.status}`);
        body = json;
        await mkdir(cacheDir(), { recursive: true });
        await writeFile(file, JSON.stringify({ at: Date.now(), body }));
      } catch (e) {
        if (e instanceof SourceUnavailableError) throw e;
        itemErrors.push({ target, message: e instanceof Error ? e.message : String(e) });
        continue;
      }
    }
    const rows = parseSerpGoogle(body, observedAt);
    fares.push(...rows);
    ctx.log(`${target}: ${rows.length} voos`);
  }
  if (!fares.length && itemErrors.length) throw new SourceUnavailableError("serpapi-google", itemErrors[0].message, true);
  return { fares, calls, partial, itemErrors };
}

export const serpapiGoogleRobot: Robot = {
  id: "serpapi-google",
  name: "Preços em dinheiro (Google Flights via SerpAPI)",
  produces: "fares_cash",
  everyMinutes: 24 * 60,
  onDemandOnly: true,
  covers: { kind: "cash" },
  source: {
    id: "serpapi-google",
    name: "Google Flights (SerpAPI)",
    access: "api_terceiros",
    termsUrl: "https://serpapi.com/legal",
    commercialUse: "a_confirmar",
    attribution: "Preços: Google Flights, via SerpAPI",
  },
  notReady: () => (process.env.SERPAPI_API_KEY ? null : "SERPAPI_API_KEY não configurada (conta em serpapi.com)"),

  // sem agenda: a cota é pequena demais para varrer rotas sozinho
  run: async () => ({ calls: 0, partial: false, itemErrors: [] }),

  collectRoute(q, ctx) {
    if (!q.dates?.length) return Promise.resolve({ calls: 0, partial: false, itemErrors: [] });
    return collect(q.origin, q.destination, q.dates, ctx);
  },
};

const BOOKING_CACHE_TTL = 6 * 3_600_000;

export type BookingResolution =
  | { status: "OK"; options: SerpBookingOption[] }
  | { status: "NO_RESULTS" | "UNAVAILABLE" | "QUOTA" | "PROVIDER_ERROR" };

/**
 * Resolve as opções diretas de compra (`booking_options`) para um `booking_token`
 * retornado pela SerpAPI, com cache em disco de 6 h e respeito ao teto diário.
 */
export async function resolveSerpBookingOptions(input: {
  bookingToken: string;
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
}): Promise<BookingResolution> {
  const key = process.env.SERPAPI_API_KEY;
  if (!key || !input.bookingToken) return { status: "UNAVAILABLE" };

  const hash = createHash("sha256").update(input.bookingToken).digest("hex").slice(0, 20);
  const file = path.join(cacheDir(), `booking-${hash}.json`);
  try {
    const hit = JSON.parse(await readFile(file, "utf8")) as { at: number; options: SerpBookingOption[] };
    if (Date.now() - hit.at < BOOKING_CACHE_TTL && Array.isArray(hit.options)) {
      return { status: "OK", options: hit.options };
    }
  } catch {}

  try {
    if (!(await reserve())) return { status: "QUOTA" };
  } catch {
    return { status: "PROVIDER_ERROR" };
  }

  const qs = new URLSearchParams({
    engine: "google_flights",
    booking_token: input.bookingToken,
    departure_id: ids(input.origin),
    arrival_id: ids(input.destination),
    outbound_date: input.departDate,
    type: input.returnDate ? "1" : "2",
    currency: "BRL",
    hl: "pt-br",
    gl: "br",
    api_key: key,
  });
  if (input.returnDate) qs.set("return_date", input.returnDate);

  try {
    const res = await fetch(`${API}?${qs}`, { signal: AbortSignal.timeout(12_000) });
    if (res.status === 429) return { status: "QUOTA" };
    if (!res.ok) return { status: "PROVIDER_ERROR" };
    const json = (await res.json()) as SerpResponse;
    if (json.error) {
      if (/no results/i.test(json.error) || /hasn't returned any results/i.test(json.error)) {
        return { status: "NO_RESULTS" };
      }
      return { status: "PROVIDER_ERROR" };
    }
    if (!Array.isArray(json.booking_options)) return { status: "PROVIDER_ERROR" };
    const options = json.booking_options;
    if (!options.length) return { status: "NO_RESULTS" };
    try {
      await mkdir(cacheDir(), { recursive: true });
      await writeFile(file, JSON.stringify({ at: Date.now(), options }));
    } catch {
      // A cache write failure must not discard a usable checkout.
    }
    return { status: "OK", options };
  } catch {
    return { status: "PROVIDER_ERROR" };
  }
}
