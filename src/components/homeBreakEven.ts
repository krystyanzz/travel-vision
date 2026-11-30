import { breakEvenMiles } from "@/core/cpm/breakEven";

export const HOME_BREAK_EVEN_MIN_CPM = 10;
export const HOME_BREAK_EVEN_MAX_CPM = 45;
export const HOME_BREAK_EVEN_PRESETS = [15, 17.5, 22, 30] as const;

export const HOME_BREAK_EVEN_EXAMPLE = {
  origin: "GRU",
  originCity: "São Paulo",
  destination: "EZE",
  destinationCity: "Buenos Aires",
  cashBrl: 627,
  estimatedTaxesBrl: 250,
  defaultCpmBrl: 17.5,
  isIllustrative: true,
} as const;

export interface HomeBreakEvenView {
  cpmBrl: number;
  ceilingMiles: number | null;
  exactMilesLabel: string;
  shortMilesLabel: string;
  netCashBrl: number;
  isIllustrative: true;
}

const intFmt = new Intl.NumberFormat("pt-BR");
const oneDecFmt = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function clampCpm(raw: number): number {
  if (!Number.isFinite(raw)) return HOME_BREAK_EVEN_EXAMPLE.defaultCpmBrl;
  const clamped = Math.min(HOME_BREAK_EVEN_MAX_CPM, Math.max(HOME_BREAK_EVEN_MIN_CPM, raw));
  return Math.round(clamped * 100) / 100;
}

/** Calcula o exemplo concreto da página inicial com o mesmo motor `breakEvenMiles` das ofertas reais. */
export function buildHomeBreakEvenView(rawCpmBrl: number): HomeBreakEvenView {
  const cpmBrl = clampCpm(rawCpmBrl);
  const netCashBrl = HOME_BREAK_EVEN_EXAMPLE.cashBrl - HOME_BREAK_EVEN_EXAMPLE.estimatedTaxesBrl;
  const be = breakEvenMiles({
    cashBrl: HOME_BREAK_EVEN_EXAMPLE.cashBrl,
    taxesBrl: HOME_BREAK_EVEN_EXAMPLE.estimatedTaxesBrl,
    cpmBrl,
  });

  if (be?.kind === "ceiling") {
    const thousands = Math.round((be.miles / 1000) * 10) / 10;
    return {
      cpmBrl,
      ceilingMiles: be.miles,
      exactMilesLabel: `${intFmt.format(be.miles)} milhas`,
      shortMilesLabel: `${oneDecFmt.format(thousands)} mil milhas`,
      netCashBrl,
      isIllustrative: true,
    };
  }

  return {
    cpmBrl,
    ceilingMiles: null,
    exactMilesLabel: "—",
    shortMilesLabel: "—",
    netCashBrl,
    isIllustrative: true,
  };
}
