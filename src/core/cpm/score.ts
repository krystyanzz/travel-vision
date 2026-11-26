import type { DealScoreResult, HistoryStats, NormalizedFare, ScoreBreakdown } from "../contracts";

function interpolate(value: number, points: readonly (readonly [number, number])[]): number {
  const [firstX, firstY] = points[0];
  if (value <= firstX) return firstY;
  for (let index = 1; index < points.length; index++) {
    const [x, y] = points[index];
    const [previousX, previousY] = points[index - 1];
    if (value <= x && x > previousX) return previousY + (y - previousY) * (value - previousX) / (x - previousX);
  }
  return points[points.length - 1][1];
}

export function scoreCpm(ratio: number): number {
  return interpolate(ratio, [[0.75, 0], [1, 15], [1.5, 32], [2.25, 45]]);
}

export function scoreHistory(kind: NormalizedFare["kind"], price: number | null, stats?: HistoryStats): number {
  if (price === null) return 0;
  if (!stats || stats.sampleCount < 8) return kind === "award" ? 12 : 35;
  const { p10, p50, p75 } = stats;
  return kind === "award"
    ? interpolate(price, [[p10, 25], [p50, 13], [p50 * 1.25, 0]])
    : interpolate(price, [[p10, 70], [p50, 40], [p75, 18], [p75 * 1.20, 0]]);
}

export function scoreQuality(fare: NormalizedFare, minDuration?: number): number {
  if (fare.stops === 0) return 20;
  if (fare.stops === 1) return minDuration && fare.durationMin && fare.durationMin <= minDuration * 1.35 ? 13 : 8;
  return fare.stops === undefined ? 0 : 3;
}

export function scoreAvailability(fare: NormalizedFare, now: Date): number {
  if (fare.availability === "mock") return 5;
  if (fare.availability === "historical") return 0;
  if (fare.availability === "cached") return now.getTime() - Date.parse(fare.observedAt) < 7_200_000 ? 6 : 4;
  if (fare.availability === "confirmed" && fare.seatsAvailable) return fare.seatsAvailable >= 2 ? 10 : 8;
  return 4;
}

export function scorePenalties(fare: NormalizedFare, taxRatio: number): number {
  const taxes = taxRatio >= 0.55 ? 20 : taxRatio >= 0.40 ? 12 : taxRatio >= 0.25 ? 5 : 0;
  const mixed = fare.mixedCabinMainLegEconomy && (fare.cabin === "business" || fare.cabin === "first") ? 15 : 0;
  return Math.min(20, taxes + mixed);
}

export function totalScore(breakdown: ScoreBreakdown, cap = 100): DealScoreResult {
  const { cpm, historical, quality, availability, penalties } = breakdown;
  const total = Math.max(0, Math.min(cap, Math.round(cpm + historical + quality + availability - penalties)));
  const label = total >= 85 ? "Achado Raro" : total >= 70 ? "Ótima Oportunidade" : total >= 50 ? "Bom Negócio" : "Preço Comum";
  return { total, label, breakdown };
}
