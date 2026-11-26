import type { FareKind, HistoryStats, NormalizedFare, PriceHistoryPoint } from "../contracts";
import type { HistorySample } from "../db/repository";

const priceFor = (point: PriceHistoryPoint, kind: FareKind) => kind === "cash" ? point.cashBrl : point.miles;

function byDay(samples: HistorySample[], fare: NormalizedFare): HistorySample[] {
  const dates = new Map<string, HistorySample>();
  for (const sample of samples) {
    const price = priceFor(sample, fare.kind);
    if (sample.kind !== fare.kind || sample.isSynthetic !== fare.isSynthetic
      || (fare.kind === "award" && fare.program !== sample.program) || price === null || price <= 0) continue;
    const date = sample.observedAt.slice(0, 10);
    const previous = dates.get(date);
    if (!previous || price < (priceFor(previous, fare.kind) ?? Infinity)) dates.set(date, sample);
  }
  return [...dates.values()];
}

export function priceHistory(samples: HistorySample[], fare: NormalizedFare): PriceHistoryPoint[] {
  return byDay(samples, fare).sort((a, b) => a.observedAt.localeCompare(b.observedAt)).slice(-30)
    .map(({ observedAt, cashBrl, miles, taxesBrl, dealScore }) => ({ observedAt, cashBrl, miles, taxesBrl, dealScore }));
}

export function historyStats(samples: HistorySample[], fare: NormalizedFare): HistoryStats | undefined {
  const prices = byDay(samples, fare).map(point => priceFor(point, fare.kind) ?? 0).sort((a, b) => a - b);
  if (!prices.length) return undefined;
  function percentile(fraction: number) {
    const position = (prices.length - 1) * fraction;
    const index = Math.floor(position);
    return prices[index] + (prices[Math.ceil(position)] - prices[index]) * (position - index);
  }
  return { sampleCount: prices.length, p10: percentile(0.10), p50: percentile(0.50), p75: percentile(0.75) };
}
