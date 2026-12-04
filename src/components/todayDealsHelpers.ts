// Cartões de "Ofertas de hoje" na home: só tarifas reais devolvidas por /api/explore.
// A referência em milhas é a faixa típica do catálogo (nunca disponibilidade) ou um resgate encontrado para a mesma viagem (trecho, data e sentido).
import type { Cabin, FareItem } from "@/core/contracts";
import { SWEET_SPOTS } from "@/core/miles/sweetSpots";
import { airportSummary } from "./airportSummary";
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
  /** Referência em milhas na MESMA cabine do cartão (ou resgate encontrado na mesma data/sentido); `null` sem referência na mesma cabine. */
  milesLabel: string | null;
  /** Referência separada de cabine superior (ex.: Executiva) quando a tarifa é Econômica e não mistura cabines na mesma linha. */
  upgradeLabel: string | null;
  href: string;
  isSynthetic: boolean;
}

const integer = new Intl.NumberFormat("pt-BR");
const countries = new Intl.DisplayNames(["pt-BR"], { type: "region" });

const cashOf = (item: FareItem) => item.pricing.cashBrl ?? null;

/** Cartão "de hoje": tarifa consultada preferencialmente nas últimas 48h. */
export const TODAY_DEALS_MAX_AGE_HOURS = 48;
/** Janela de fallback (7 dias) usada apenas quando nenhuma tarifa caiu nas últimas 48h, evitando Home vazia. */
export const TODAY_DEALS_FALLBACK_MAX_AGE_HOURS = 168;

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

function milesLabels(fare: FareItem, awards: FareItem[]): { milesLabel: string | null; upgradeLabel: string | null } {
  // Resgate encontrado só vale para a MESMA viagem do cartão (data e sentido) e mesma cabine.
  const sameDay = awards
    .filter(a => sameTrip(a, fare))
    .sort((a, b) => (a.pricing.miles ?? 0) - (b.pricing.miles ?? 0));
  const foundSameCabin = sameDay.find(a => a.cabin === fare.cabin);
  const refs = SWEET_SPOTS.filter(s => s.corridor.origins.includes(fare.origin) && s.corridor.destinations.includes(fare.destination));
  const scope = fare.returnDate ? " (só ida)" : "";

  let milesLabel: string | null = null;
  if (foundSameCabin?.pricing.miles != null) {
    const program = foundSameCabin.programName ?? foundSameCabin.program;
    milesLabel = `Em milhas: ${integer.format(foundSameCabin.pricing.miles)} milhas + taxas${program ? ` · ${program}` : ""}`;
  } else {
    const sameCabinRef = refs.find(s => s.cabin === fare.cabin);
    if (sameCabinRef) {
      milesLabel = `Em milhas: ${integer.format(sameCabinRef.typicalMilesFrom)}–${integer.format(sameCabinRef.typicalMilesTo)} mi · ${sameCabinRef.programName} · faixa típica${scope}`;
    }
  }

  let upgradeLabel: string | null = null;
  const premiumRef =
    fare.cabin === "economy" ? refs.find(s => s.cabin === "business" || s.cabin === "first") : undefined;
  if (!milesLabel && premiumRef) {
    upgradeLabel = `${milesPrefix(premiumRef.cabin, fare.cabin)}: ${integer.format(premiumRef.typicalMilesFrom)}–${integer.format(premiumRef.typicalMilesTo)} mi · ${premiumRef.programName} · faixa típica${scope}`;
  }

  return { milesLabel, upgradeLabel };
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
  opts: { today: string; now: Date; origin?: string | null; max?: number; maxAgeHours?: number; fallbackMaxAgeHours?: number },
): TodayDealCard[] {
  const maxAgeHours = opts.maxAgeHours ?? TODAY_DEALS_MAX_AGE_HOURS;
  const fallbackMaxAgeHours = Math.max(maxAgeHours, opts.fallbackMaxAgeHours ?? TODAY_DEALS_FALLBACK_MAX_AGE_HOURS);
  const baseEligible = items.filter(
    item =>
      item.departDate >= opts.today &&
      (!opts.origin || item.origin === opts.origin),
  );
  const freshEligible = baseEligible.filter(item => observedRecently(item, opts.now, maxAgeHours));
  const hasFreshCash = freshEligible.some(
    item => item.kind === "cash" && cashOf(item) != null && Number.isFinite(cashOf(item)) && cashOf(item)! > 0,
  );
  const eligible = hasFreshCash
    ? freshEligible
    : baseEligible.filter(item => observedRecently(item, opts.now, fallbackMaxAgeHours));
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
      const place = airportSummary(fare.destination);
      const cashBrl = cashOf(fare)!;
      const params = new URLSearchParams({ origins: fare.origin, destinations: fare.destination });
      const { milesLabel, upgradeLabel } = milesLabels(fare, awards);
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
        milesLabel,
        upgradeLabel,
        href: `/explorar?${params.toString()}`,
        isSynthetic: fare.isSynthetic,
      };
    });
}

/** "Vitória (VIX)" quando o aeroporto é conhecido; senão só o código. */
export function originLabel(code: string): string {
  const city = airportSummary(code)?.city;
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
