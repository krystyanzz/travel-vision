import type { CpmReason, CpmResult, FxRates, HistoryStats, Money, NormalizedCashFare, NormalizedFare,
  ScoringResult, ScoringWarning, Verdict } from "../contracts";
import { benchmarkForProgram } from "./benchmarks";
import { scoreAvailability, scoreCpm, scoreHistory, scorePenalties, scoreQuality, totalScore } from "./score";

export const DAY_MS = 86_400_000;
export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const roundNullable = (value: number | null) => value === null ? null : round2(value);
export const verdictLabelPtBr = { MILES: "VALE MILHAS", CASH: "VALE DINHEIRO", HOLD: "AGUARDAR" } as const;

export function convertToBrl(money: Money, fx: FxRates, now: Date, synthetic = false) {
  if (money.currency === "BRL") return { amount: money.amount, rate: null, quotedAt: null };
  const quote = fx[money.currency];
  const age = quote ? now.getTime() - Date.parse(quote.quotedAt) : Infinity;
  if (!quote || quote.sourceId !== "bcb-ptax" || (!synthetic && quote.isSynthetic)
    || !Number.isFinite(quote.sell) || quote.sell <= 0 || !(age >= 0 && age <= 7 * DAY_MS)) {
    return { amount: null, rate: null, quotedAt: null };
  }
  return { amount: money.amount * quote.sell, rate: quote.sell, quotedAt: quote.quotedAt };
}

export function equivalentCash(fare: NormalizedFare, cash: NormalizedCashFare): boolean {
  return fare.origin === cash.origin && fare.destination === cash.destination && fare.departDate === cash.departDate
    && fare.returnDate === cash.returnDate && fare.cabin === cash.cabin && fare.isSynthetic === cash.isSynthetic;
}

interface ScoreInput {
  fare: NormalizedFare;
  cash?: NormalizedCashFare;
  fx?: FxRates;
  history?: HistoryStats;
  minRouteDurationMin?: number;
  userCpmCostBrl?: number;
  milesExpiringSoon?: boolean;
}

export class DealScoringEngine {
  constructor(private readonly now: () => Date = () => new Date()) {}

  evaluate({ fare, cash, fx = {}, history, minRouteDurationMin, userCpmCostBrl, milesExpiringSoon }: ScoreInput): ScoringResult {
    const now = this.now();
    const warnings: ScoringWarning[] = [];
    if (!history || history.sampleCount < 8) warnings.push("INSUFFICIENT_HISTORY");
    const quality = scoreQuality(fare, minRouteDurationMin);
    const availability = scoreAvailability(fare, now);
    const cpmBase = { achievedBrl: null, referenceCostBrl: null, awardEffectiveCostBrl: null,
      savingsBrl: null, savingsPct: null };

    if (fare.kind === "cash") {
      const converted = convertToBrl(fare.price, fx, now, fare.isSynthetic);
      const missingFx = converted.amount === null;
      if (missingFx) warnings.push("MISSING_OR_STALE_FX_RATE");
      const historical = scoreHistory("cash", converted.amount, history);
      const dealScore = totalScore({ cpm: 0, historical, quality, availability, penalties: 0 });
      const verdict = !missingFx && dealScore.total >= 65 ? "CASH" : "HOLD";
      return {
        pricing: { cashOriginal: fare.price, cashBrl: roundNullable(converted.amount),
          fxRateUsed: converted.rate, fxQuotedAt: converted.quotedAt },
        cpm: { ...cpmBase, verdict, verdictLabelPtBr: verdictLabelPtBr[verdict],
          reason: missingFx ? "MISSING_OR_STALE_FX_RATE" : "CASH_HISTORY" },
        dealScore, warnings,
      };
    }

    const comparator = cash && equivalentCash(fare, cash) ? cash : undefined;
    const cashBrl = comparator ? convertToBrl(comparator.price, fx, now, fare.isSynthetic).amount : null;
    const taxes = fare.taxes ? convertToBrl(fare.taxes, fx, now, fare.isSynthetic)
      : { amount: null, rate: null, quotedAt: null };
    const cost = userCpmCostBrl ?? benchmarkForProgram(fare.program);
    const invalid = !Number.isFinite(fare.miles) || fare.miles <= 0 || !Number.isFinite(cost) || cost <= 0
      || (comparator !== undefined && (!Number.isFinite(comparator.price.amount) || comparator.price.amount <= 0))
      || (fare.taxes !== undefined && (!Number.isFinite(fare.taxes.amount) || fare.taxes.amount < 0));
    const stalePair = comparator && Math.abs(Date.parse(comparator.observedAt) - Date.parse(fare.observedAt)) > 2 * DAY_MS;

    const warning = invalid ? "INVALID_INPUT"
      : (fare.taxes && taxes.amount === null) || (comparator && cashBrl === null) ? "MISSING_OR_STALE_FX_RATE"
      : !comparator ? "MISSING_CASH_REFERENCE"
      : stalePair ? "STALE_COMPARISON_PAIR"
      : !fare.taxes ? "MISSING_AWARD_TAXES" : undefined;
    if (warning) warnings.push(warning);
    const valid = !warning && cashBrl !== null && taxes.amount !== null;
    const achieved = valid ? (cashBrl - taxes.amount) / (fare.miles / 1000) : null;
    const taxRatio = valid ? taxes.amount / cashBrl : 0;
    const effective = !invalid && taxes.amount !== null ? fare.miles / 1000 * cost + taxes.amount : null;
    const savings = valid && effective !== null ? cashBrl - effective : null;
    let verdict: Verdict = "HOLD";
    let reason: CpmReason = warning ?? "INDIFFERENCE";

    if (achieved !== null) {
      if (taxRatio >= 0.55 || achieved <= 0) {
        verdict = "CASH";
        reason = "HIGH_TAXES";
      } else if (achieved >= cost * 1.08) {
        verdict = "MILES";
        reason = "ABOVE_REFERENCE";
      } else if (achieved <= cost * 0.92) {
        verdict = "CASH";
        reason = "BELOW_REFERENCE";
      }
    }

    const cpm: CpmResult = {
      achievedBrl: roundNullable(achieved), referenceCostBrl: invalid ? null : round2(cost),
      awardEffectiveCostBrl: roundNullable(effective), savingsBrl: roundNullable(savings),
      savingsPct: savings !== null && cashBrl ? round2(savings / cashBrl * 100) : null,
      verdict, reason, verdictLabelPtBr: verdictLabelPtBr[verdict],
      ...(reason === "INDIFFERENCE" && milesExpiringSoon ? { expiringMilesHint: true } : {}),
    };
    const dealScore = totalScore({
      cpm: achieved === null ? 0 : scoreCpm(achieved / cost),
      historical: scoreHistory("award", invalid ? null : fare.miles, history),
      quality, availability, penalties: scorePenalties(fare, taxRatio),
    }, achieved === null ? 65 : 100);
    return {
      pricing: { miles: fare.miles, taxesOriginal: fare.taxes ?? null, taxesBrl: roundNullable(taxes.amount),
        fxRateUsed: taxes.rate, fxQuotedAt: taxes.quotedAt, cashReferenceBrl: roundNullable(cashBrl),
        cashReferenceProviderId: comparator?.providerId ?? null },
      cpm, dealScore, warnings,
    };
  }
}
