// Cartões de "Ofertas de hoje" na home: só tarifas reais devolvidas por /api/explore.
// A referência em milhas é a faixa típica do catálogo (nunca disponibilidade) ou um resgate encontrado para a mesma viagem (trecho, data e sentido).
import { airport } from "@/core/airportsDb";
import type { Cabin, FareItem } from "@/core/contracts";
import { SWEET_SPOTS } from "@/core/miles/sweetSpots";
import { CABIN_LABELS, formatBrl, formatShortDate } from "./exploreHelpers";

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
  /** "Em milhas: … · faixa típica" ou o resgate encontrado na mesma data e sentido; `null` sem referência. */
  milesLabel: string | null;
  href: string;
  isSynthetic: boolean;
}

const integer = new Intl.NumberFormat("pt-BR");
const countries = new Intl.DisplayNames(["pt-BR"], { type: "region" });

const cashOf = (item: FareItem) => item.pricing.cashBrl ?? null;

/** Cartão "de hoje": tarifa consultada há no máximo este tempo (snapshot velho do cache não entra). */
export const TODAY_DEALS_MAX_AGE_HOURS = 48;

function dateLabel(item: FareItem, today: string): string {
  const year = today.slice(0, 4);
  // mesmo formatador do Explorar ("10 de mar"), com o ano só quando não é o corrente
  const day = (date: string) => (date.slice(0, 4) === year ? formatShortDate(date) : `${formatShortDate(date)} ${date.slice(0, 4)}`);
  return item.returnDate ? `${day(item.departDate)} – ${day(item.returnDate)}` : day(item.departDate);
}

function milesPrefix(milesCabin: Cabin, fareCabin: Cabin): string {
  return milesCabin === fareCabin ? "Em milhas" : `${CABIN_LABELS[milesCabin]} em milhas`;
}

/** Mesmo trecho, mesma data de ida e mesmo sentido (só ida × ida e volta, com a mesma volta). */
function sameTrip(a: FareItem, b: FareItem): boolean {
  return (
    a.origin === b.origin &&
    a.destination === b.destination &&
    a.departDate === b.departDate &&
    (a.returnDate ?? null) === (b.returnDate ?? null)
  );
}

function milesLabel(fare: FareItem, awards: FareItem[]): string | null {
  // Resgate encontrado só vale para a MESMA viagem do cartão (data e sentido): um resgate de outro dia
  // ao lado da data da tarifa pareceria assento em milhas naquela data. Prefere a mesma cabine.
  const sameDay = awards
    .filter(a => sameTrip(a, fare))
    .sort((a, b) => (a.pricing.miles ?? 0) - (b.pricing.miles ?? 0));
  const found = sameDay.find(a => a.cabin === fare.cabin) ?? sameDay[0];
  if (found?.pricing.miles != null) {
    const program = found.programName ?? found.program;
    return `${milesPrefix(found.cabin, fare.cabin)}: ${integer.format(found.pricing.miles)} milhas + taxas${program ? ` · ${program}` : ""}`;
  }
  const refs = SWEET_SPOTS.filter(s => s.corridor.origins.includes(fare.origin) && s.corridor.destinations.includes(fare.destination));
  const ref = refs.find(s => s.cabin === fare.cabin) ?? refs[0];
  if (!ref) return null;
  // a faixa do catálogo é por trecho; num cartão de ida e volta isso precisa ficar explícito
  const scope = fare.returnDate ? " (só ida)" : "";
  return `${milesPrefix(ref.cabin, fare.cabin)}: ${integer.format(ref.typicalMilesFrom)}–${integer.format(ref.typicalMilesTo)} mi · ${ref.programName} · faixa típica${scope}`;
}

function observedRecently(item: FareItem, now: Date, maxAgeHours: number): boolean {
  const observed = Date.parse(item.observedAt);
  if (!Number.isFinite(observed)) return false;
  return now.getTime() - observed <= maxAgeHours * 3_600_000;
}

/**
 * Melhor tarifa em dinheiro por destino (partida a partir de hoje, consultada recentemente e, se houver,
 * saindo da origem lembrada), da mais barata para a mais cara.
 */
export function pickTodayDeals(
  items: FareItem[],
  opts: { today: string; now: Date; origin?: string | null; max?: number; maxAgeHours?: number },
): TodayDealCard[] {
  const maxAgeHours = opts.maxAgeHours ?? TODAY_DEALS_MAX_AGE_HOURS;
  const eligible = items.filter(
    item =>
      item.departDate >= opts.today &&
      (!opts.origin || item.origin === opts.origin) &&
      observedRecently(item, opts.now, maxAgeHours),
  );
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

/** Resumo curto para leitor de tela (a grade em si não é anunciada inteira). */
export function todayDealsSummary(count: number): string {
  if (count === 0) return "Nenhuma oferta encontrada.";
  return count === 1 ? "1 oferta carregada." : `${count} ofertas carregadas.`;
}

export function todayDealsExploreHref(origin: string | null): string {
  return origin ? `/explorar?${new URLSearchParams({ origins: origin }).toString()}` : "/explorar";
}
