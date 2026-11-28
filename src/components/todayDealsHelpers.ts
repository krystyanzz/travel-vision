// Cartões de "Ofertas de hoje" na home: só tarifas reais devolvidas por /api/explore.
// A referência em milhas é a faixa típica do catálogo (nunca disponibilidade) ou um resgate encontrado no mesmo trecho.
import { airport } from "@/core/airportsDb";
import type { Cabin, FareItem } from "@/core/contracts";
import { SWEET_SPOTS } from "@/core/miles/sweetSpots";
import { CABIN_LABELS, formatBrl } from "./exploreHelpers";

export const TODAY_DEALS_MAX = 6;

export interface TodayDealCard {
  destination: string;
  origin: string;
  city: string;
  country?: string;
  cashBrl: number;
  departDate: string;
  priceLabel: string;
  dateLabel: string;
  routeLabel: string;
  cabinLabel: string;
  tripLabel: "só ida" | "ida e volta";
  /** "Em milhas: … · faixa típica" ou o resgate encontrado no mesmo trecho; `null` sem referência. */
  milesLabel: string | null;
  href: string;
  isSynthetic: boolean;
}

const integer = new Intl.NumberFormat("pt-BR");
const countries = new Intl.DisplayNames(["pt-BR"], { type: "region" });

const dayMonth = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });

const cashOf = (item: FareItem) => item.pricing.cashBrl ?? null;

/** "10 mar" por partes (o texto do Intl varia entre motores: "10 de mar.", "10 mar."). */
function shortDay(civilDate: string): string {
  const parts = dayMonth.formatToParts(new Date(`${civilDate}T12:00:00Z`));
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? "";
  return `${pick("day")} ${pick("month").replace(".", "")}`;
}

function dateLabel(item: FareItem, today: string): string {
  const year = today.slice(0, 4);
  const day = (date: string) => (date.slice(0, 4) === year ? shortDay(date) : `${shortDay(date)} ${date.slice(0, 4)}`);
  return item.returnDate ? `${day(item.departDate)} – ${day(item.returnDate)}` : day(item.departDate);
}

function milesPrefix(milesCabin: Cabin, fareCabin: Cabin): string {
  return milesCabin === fareCabin ? "Em milhas" : `${CABIN_LABELS[milesCabin]} em milhas`;
}

function milesLabel(fare: FareItem, awards: FareItem[]): string | null {
  // resgate encontrado no mesmo trecho: o de menos milhas, preferindo a mesma cabine da tarifa
  const sameRoute = awards
    .filter(a => a.origin === fare.origin && a.destination === fare.destination)
    .sort((a, b) => (a.pricing.miles ?? 0) - (b.pricing.miles ?? 0));
  const found = sameRoute.find(a => a.cabin === fare.cabin) ?? sameRoute[0];
  if (found?.pricing.miles != null) {
    const program = found.programName ?? found.program;
    return `${milesPrefix(found.cabin, fare.cabin)}: ${integer.format(found.pricing.miles)} milhas + taxas${program ? ` · ${program}` : ""}`;
  }
  const refs = SWEET_SPOTS.filter(s => s.corridor.origins.includes(fare.origin) && s.corridor.destinations.includes(fare.destination));
  const ref = refs.find(s => s.cabin === fare.cabin) ?? refs[0];
  if (!ref) return null;
  return `${milesPrefix(ref.cabin, fare.cabin)}: ${integer.format(ref.typicalMilesFrom)}–${integer.format(ref.typicalMilesTo)} mi · ${ref.programName} · faixa típica`;
}

/** Melhor tarifa em dinheiro por destino (a partir de hoje e, se houver, da origem lembrada), da mais barata para a mais cara. */
export function pickTodayDeals(
  items: FareItem[],
  opts: { today: string; origin?: string | null; max?: number },
): TodayDealCard[] {
  const eligible = items.filter(item => item.departDate >= opts.today && (!opts.origin || item.origin === opts.origin));
  const awards = eligible.filter(item => item.kind === "award" && item.pricing.miles != null && item.pricing.miles > 0);

  const best = new Map<string, FareItem>();
  for (const item of eligible) {
    const price = cashOf(item);
    if (item.kind !== "cash" || price == null || !Number.isFinite(price) || price <= 0) continue;
    const current = best.get(item.destination);
    if (!current || price < cashOf(current)!) best.set(item.destination, item);
  }

  return Array.from(best.values())
    .sort((a, b) => cashOf(a)! - cashOf(b)! || a.destination.localeCompare(b.destination))
    .slice(0, opts.max ?? TODAY_DEALS_MAX)
    .map(fare => {
      const place = airport(fare.destination);
      const cashBrl = cashOf(fare)!;
      const params = new URLSearchParams({ origins: fare.origin, destinations: fare.destination });
      return {
        destination: fare.destination,
        origin: fare.origin,
        city: place?.city || fare.destination,
        country: place?.country ? countries.of(place.country) : undefined,
        cashBrl,
        departDate: fare.departDate,
        priceLabel: formatBrl(cashBrl, true),
        dateLabel: dateLabel(fare, opts.today),
        routeLabel: `${fare.origin} → ${fare.destination}`,
        cabinLabel: CABIN_LABELS[fare.cabin],
        tripLabel: fare.returnDate ? "ida e volta" : "só ida",
        milesLabel: milesLabel(fare, awards),
        href: `/explorar?${params.toString()}`,
        isSynthetic: fare.isSynthetic,
      };
    });
}

/** "Vitória (VIX)" quando o aeroporto é conhecido; senão só o código. */
export function originLabel(code: string): string {
  const city = airport(code)?.city;
  return city ? `${city} (${code})` : code;
}

export function todayDealsEmptyMessage(origin: string | null): string {
  return origin
    ? `Ainda sem ofertas saindo de ${originLabel(origin)} — veja o Explorar.`
    : "Ainda sem ofertas por aqui — veja o Explorar.";
}

export function todayDealsExploreHref(origin: string | null): string {
  return origin ? `/explorar?${new URLSearchParams({ origins: origin }).toString()}` : "/explorar";
}
