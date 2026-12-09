import type { AwardPricingModel, AwardRegion, Cabin } from "../contracts";

export interface ChartEstimateResult {
  program: string;
  pricingModel: Exclude<AwardPricingModel, "dynamic">;
  chartModel: "distance" | "zone";
  ruleVersion: string;
  sourceUrl: string;
  checkedAt: string;
  deepLink: string;
  miles: number;
  milesRange: { min: number; max: number } | null;
  operatingCarriers: string[];
  note: string;
}

const CHECKED_AT = "2026-12-09";

// ---------------------------------------------------------------------------
// 1. Iberia Club / British Airways Club (Avios — Distance-based one-way chart)
// ---------------------------------------------------------------------------
const AVIOS_BANDS: Array<{
  maxMiles: number;
  economy: [number, number];
  premium_economy: [number, number];
  business: [number, number];
  first: [number, number];
}> = [
  { maxMiles: 650, economy: [7_500, 11_000], premium_economy: [11_250, 16_500], business: [15_000, 22_000], first: [22_500, 33_000] },
  { maxMiles: 1_150, economy: [9_500, 14_000], premium_economy: [14_250, 21_000], business: [19_000, 28_000], first: [28_500, 42_000] },
  { maxMiles: 2_000, economy: [11_000, 16_500], premium_economy: [16_500, 24_750], business: [22_000, 33_000], first: [33_000, 49_500] },
  { maxMiles: 3_000, economy: [13_000, 20_000], premium_economy: [19_500, 30_000], business: [26_000, 40_000], first: [39_000, 60_000] },
  { maxMiles: 4_000, economy: [17_000, 25_000], premium_economy: [25_500, 37_500], business: [34_000, 50_000], first: [51_000, 75_000] },
  { maxMiles: 5_500, economy: [21_250, 32_000], premium_economy: [31_875, 48_000], business: [42_500, 64_000], first: [63_750, 96_000] },
  { maxMiles: 6_500, economy: [25_500, 38_000], premium_economy: [38_250, 57_000], business: [51_000, 76_000], first: [76_500, 114_000] },
  { maxMiles: 7_000, economy: [29_750, 44_500], premium_economy: [44_625, 66_750], business: [59_500, 89_000], first: [89_250, 133_500] },
  { maxMiles: Number.POSITIVE_INFINITY, economy: [35_000, 52_000], premium_economy: [52_500, 78_000], business: [70_000, 104_000], first: [105_000, 156_000] },
];

function estimateAvios(distanceMiles: number, cabin: Cabin): ChartEstimateResult {
  const band = AVIOS_BANDS.find((b) => distanceMiles <= b.maxMiles) ?? AVIOS_BANDS[AVIOS_BANDS.length - 1];
  const [min, max] = band[cabin];
  return {
    program: "avios",
    pricingModel: "chart_distance",
    chartModel: "distance",
    ruleVersion: "iberia-ba-avios-2026-v1",
    sourceUrl: "https://www.iberia.com/br/iberia-club/",
    checkedAt: CHECKED_AT,
    deepLink: "https://www.iberia.com/br/iberia-club/",
    miles: min,
    milesRange: { min, max },
    operatingCarriers: ["IB", "BA", "QR", "LA"],
    note: "Faixa off-peak a peak por distância (voo direto/por trecho em Avios).",
  };
}

// ---------------------------------------------------------------------------
// 2. Air Canada Aeroplan (Partner Region + Distance Chart, one-way)
// ---------------------------------------------------------------------------
type AeroplanRow = { maxMiles: number; economy: number; premium_economy: number; business: number; first: number };

const AEROPLAN_AMERICAS: AeroplanRow[] = [
  { maxMiles: 500, economy: 10_000, premium_economy: 15_000, business: 20_000, first: 30_000 },
  { maxMiles: 1_500, economy: 15_000, premium_economy: 22_500, business: 30_000, first: 45_000 },
  { maxMiles: 2_750, economy: 20_000, premium_economy: 30_000, business: 40_000, first: 60_000 },
  { maxMiles: 4_500, economy: 30_000, premium_economy: 40_000, business: 50_000, first: 70_000 },
  { maxMiles: Number.POSITIVE_INFINITY, economy: 35_000, premium_economy: 47_500, business: 60_000, first: 85_000 },
];

const AEROPLAN_ATLANTIC: AeroplanRow[] = [
  { maxMiles: 4_000, economy: 35_000, premium_economy: 50_000, business: 60_000, first: 90_000 },
  { maxMiles: 6_000, economy: 40_000, premium_economy: 55_000, business: 70_000, first: 100_000 },
  { maxMiles: 8_000, economy: 55_000, premium_economy: 70_000, business: 87_500, first: 130_000 },
  { maxMiles: Number.POSITIVE_INFINITY, economy: 60_000, premium_economy: 80_000, business: 110_000, first: 140_000 },
];

const AEROPLAN_PACIFIC: AeroplanRow[] = [
  { maxMiles: 7_500, economy: 50_000, premium_economy: 65_000, business: 75_000, first: 110_000 },
  { maxMiles: 11_000, economy: 60_000, premium_economy: 77_500, business: 87_500, first: 130_000 },
  { maxMiles: Number.POSITIVE_INFINITY, economy: 65_000, premium_economy: 85_000, business: 115_000, first: 145_000 },
];

function selectAeroplanTable(a: AwardRegion, b: AwardRegion): AeroplanRow[] {
  const pair = new Set([a, b]);
  if (pair.has("asia_oceania")) return AEROPLAN_PACIFIC;
  if (pair.has("europe") || pair.has("africa_middle_east")) return AEROPLAN_ATLANTIC;
  return AEROPLAN_AMERICAS;
}

function estimateAeroplan(distanceMiles: number, originRegion: AwardRegion, destRegion: AwardRegion, cabin: Cabin): ChartEstimateResult {
  const table = selectAeroplanTable(originRegion, destRegion);
  const band = table.find((r) => distanceMiles <= r.maxMiles) ?? table[table.length - 1];
  const miles = band[cabin];
  return {
    program: "aeroplan",
    pricingModel: "chart_distance",
    chartModel: "distance",
    ruleVersion: "aeroplan-partner-2026-v1",
    sourceUrl: "https://www.aircanada.com/aeroplan",
    checkedAt: CHECKED_AT,
    deepLink: "https://www.aircanada.com/aeroplan",
    miles,
    milesRange: null,
    operatingCarriers: ["AC", "TP", "LH", "LX", "CM", "UA", "AD", "G3"],
    note: "Tabela de parceiros Aeroplan por zona e distância total do itinerário (um trecho).",
  };
}

// ---------------------------------------------------------------------------
// 3. TAP Miles&Go (Zone-based Star Alliance / TAP reference chart, one-way)
// ---------------------------------------------------------------------------
type ZonePricing = {
  economy: [number, number];
  business: [number, number];
  first?: [number, number];
};

function tapZonePair(a: AwardRegion, b: AwardRegion): ZonePricing | null {
  const key = [a, b].sort().join(":");
  switch (key) {
    case "south_america:south_america":
      return { economy: [17_500, 25_000], business: [35_000, 45_000] };
    case "central_america_caribbean:south_america":
      return { economy: [25_000, 32_500], business: [50_000, 62_500] };
    case "north_america:south_america":
      return { economy: [35_000, 45_000], business: [75_000, 90_000], first: [110_000, 125_000] };
    case "europe:south_america":
      return { economy: [39_500, 50_000], business: [100_000, 115_000], first: [130_000, 145_000] };
    case "africa_middle_east:south_america":
      return { economy: [45_000, 55_000], business: [105_000, 120_000], first: [135_000, 150_000] };
    case "asia_oceania:south_america":
      return { economy: [55_000, 65_000], business: [120_000, 140_000], first: [155_000, 175_000] };
    case "europe:europe":
      return { economy: [12_500, 17_500], business: [25_000, 35_000] };
    case "europe:north_america":
      return { economy: [29_000, 35_000], business: [72_500, 85_000], first: [105_000, 120_000] };
    default:
      return null;
  }
}

function estimateTap(originRegion: AwardRegion, destRegion: AwardRegion, cabin: Cabin): ChartEstimateResult | null {
  if (cabin === "premium_economy") return null;
  const pricing = tapZonePair(originRegion, destRegion);
  if (!pricing) return null;
  const range = cabin === "first" ? pricing.first : pricing[cabin];
  if (!range) return null;
  return {
    program: "tap",
    pricingModel: "chart_zone",
    chartModel: "zone",
    ruleVersion: "tap-milesgo-zone-2026-v1",
    sourceUrl: "https://www.flytap.com/pt-br/miles-and-go",
    checkedAt: CHECKED_AT,
    deepLink: "https://www.flytap.com/pt-br/miles-and-go",
    miles: range[0],
    milesRange: { min: range[0], max: range[1] },
    operatingCarriers: ["TP", "LH", "LX", "AC", "UA", "CM", "TK", "AV"],
    note: "Tabela por zonas TAP Miles&Go / Star Alliance (um trecho; conferir elegibilidade do parceiro).",
  };
}

// ---------------------------------------------------------------------------
// 4. American Airlines AAdvantage (Partner Zone Award Chart, one-way)
// ---------------------------------------------------------------------------
type AaZonePricing = {
  economy: number;
  premium_economy: number;
  business: number;
  first?: number;
};

function aadvantageZonePair(a: AwardRegion, b: AwardRegion): AaZonePricing | null {
  const key = [a, b].sort().join(":");
  switch (key) {
    case "south_america:south_america":
      return { economy: 10_000, premium_economy: 15_000, business: 20_000 };
    case "central_america_caribbean:south_america":
      return { economy: 20_000, premium_economy: 30_000, business: 40_000 };
    case "north_america:south_america":
      return { economy: 30_000, premium_economy: 40_000, business: 57_500, first: 85_000 };
    case "europe:south_america":
      return { economy: 42_500, premium_economy: 55_000, business: 75_000, first: 115_000 };
    case "africa_middle_east:south_america":
      return { economy: 45_000, premium_economy: 60_000, business: 80_000, first: 120_000 };
    case "asia_oceania:south_america":
      return { economy: 50_000, premium_economy: 67_500, business: 90_000, first: 130_000 };
    case "europe:north_america":
      return { economy: 30_000, premium_economy: 40_000, business: 57_500, first: 85_000 };
    default:
      return null;
  }
}

function estimateAAdvantage(originRegion: AwardRegion, destRegion: AwardRegion, cabin: Cabin): ChartEstimateResult | null {
  const pricing = aadvantageZonePair(originRegion, destRegion);
  if (!pricing) return null;
  const miles = cabin === "first" ? pricing.first : pricing[cabin];
  if (!miles) return null;
  return {
    program: "aadvantage",
    pricingModel: "chart_zone",
    chartModel: "zone",
    ruleVersion: "aadvantage-partner-2026-v1",
    sourceUrl: "https://www.aa.com/i18n/aadvantage-program/miles/redeem/award-travel/flight-award-chart.jsp",
    checkedAt: CHECKED_AT,
    deepLink: "https://www.aa.com/booking/find-flights",
    miles,
    milesRange: null,
    operatingCarriers: ["AA", "BA", "IB", "QR", "JL", "G3"],
    note: "Tabela de parceiros AAdvantage (um trecho; voos próprios da AA têm preço dinâmico).",
  };
}

export const CHART_ESTIMATE_PROGRAMS = ["avios", "aeroplan", "tap", "aadvantage"] as const;

export function estimateAwardCharts(input: {
  distanceMiles: number;
  originRegion: AwardRegion;
  destinationRegion: AwardRegion;
  cabin: Cabin;
  programs?: string[];
}): ChartEstimateResult[] {
  const allowed = input.programs?.length ? new Set(input.programs) : null;
  const results: ChartEstimateResult[] = [];

  if (!allowed || allowed.has("avios")) {
    results.push(estimateAvios(input.distanceMiles, input.cabin));
  }
  if (!allowed || allowed.has("aeroplan")) {
    results.push(estimateAeroplan(input.distanceMiles, input.originRegion, input.destinationRegion, input.cabin));
  }
  if (!allowed || allowed.has("tap")) {
    const tap = estimateTap(input.originRegion, input.destinationRegion, input.cabin);
    if (tap) results.push(tap);
  }
  if (!allowed || allowed.has("aadvantage")) {
    const aa = estimateAAdvantage(input.originRegion, input.destinationRegion, input.cabin);
    if (aa) results.push(aa);
  }

  return results;
}
