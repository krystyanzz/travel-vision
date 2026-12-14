import { breakEvenMiles } from "@/core/cpm/breakEven";
import { airport } from "@/core/airportsDb";
import type { FareItem } from "@/core/contracts";

export function fareSearchHref(fare: Pick<FareItem, "origin" | "destination" | "departDate" | "returnDate" | "cabin">) {
  const params = new URLSearchParams({ de: fare.origin, para: fare.destination, ida: fare.departDate });
  if (fare.returnDate) params.set("volta", fare.returnDate);
  params.set("cabine", fare.cabin);
  return "/busca?" + params;
}

export function homeBreakEven(cashBrl: number, origin: string, destination: string, roundTrip: boolean, saved: number | null) {
  const domestic = airport(origin)?.country === "BR" && airport(destination)?.country === "BR";
  const taxesBrl = (domestic ? 55 : 280) * (roundTrip ? 2 : 1);
  const cpmBrl = saved ?? 25;
  const result = breakEvenMiles({ cashBrl, taxesBrl, cpmBrl });
  if (result?.kind !== "ceiling" || !result.miles) return null;
  return { miles: result.miles, label: `até ${result.miles.toLocaleString("pt-BR")} milhas`,
    basis: `Taxas estimadas de R$ ${taxesBrl} e milheiro de R$ ${cpmBrl.toLocaleString("pt-BR")}` };
}
