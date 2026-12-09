import type { AwardOfferV2 } from "@/core/contracts/awards";
import type { PriceHistoryPoint } from "@/core/contracts/fares";
import { round2 } from "@/core/cpm/engine";
import { isExpired, type WalletEntry } from "@/core/miles/wallet";

const currency = new Intl.NumberFormat("pt-BR", {
  style: "currency", currency: "BRL", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

export function computeTypicalCashSavings(
  historyPoints: readonly Pick<PriceHistoryPoint, "cashBrl">[],
  currentCashBrl: number | null | undefined,
) {
  if (currentCashBrl == null || !Number.isFinite(currentCashBrl) || currentCashBrl <= 0) return null;
  const values = historyPoints.map(point => point.cashBrl)
    .filter((price): price is number => price != null && Number.isFinite(price) && price > 0)
    .sort((a, b) => a - b);
  const sampleCount = values.length;
  if (sampleCount < 8) return null;
  const mid = Math.floor(sampleCount / 2);
  const medianBrl = (values[mid] + values[Math.floor((sampleCount - 1) / 2)]) / 2;
  const savingsBrl = medianBrl - currentCashBrl;
  const savingsPct = savingsBrl / medianBrl * 100;
  if (savingsBrl < 50 || savingsPct < 5) return null;
  return {
    medianBrl: round2(medianBrl), savingsBrl: round2(savingsBrl), savingsPct: round2(savingsPct), sampleCount,
    labelPtBr: `${currency.format(savingsBrl)} abaixo do típico (${sampleCount} amostras)`,
  };
}

type CoverageOffer = Pick<AwardOfferV2, "program" | "programName" | "miles" | "milesRange" | "transferPaths">;

/** Compare direct miles and each verified bank top-up separately, in the source's own units. */
export function computeWalletCoverageForOffer(offer: CoverageOffer, wallet: readonly WalletEntry[], today: Date) {
  const balances = new Map<string, number>();
  for (const entry of wallet) {
    if (!Number.isFinite(entry.balance) || entry.balance <= 0 || isExpired(entry, today)) continue;
    balances.set(entry.programId, (balances.get(entry.programId) ?? 0) + entry.balance);
  }
  const target = offer.milesRange?.max ?? offer.miles;
  const directMiles = balances.get(offer.program) ?? 0;
  const remainingMiles = Math.max(0, target - directMiles);
  const direct = {
    sourceName: offer.programName, balance: directMiles, directMiles, missing: remainingMiles, isTransfer: false,
  };
  if (remainingMiles === 0) return direct;

  let best = directMiles > 0 ? direct : null;
  let bestFraction = 0;
  for (const path of offer.transferPaths) {
    const balance = balances.get(path.bankId);
    if (!path.verified || !balance) continue;
    const required = Math.max(path.minPoints ?? 0, Math.ceil(remainingMiles / path.ratio));
    const fraction = balance / required;
    if (fraction <= bestFraction) continue;
    bestFraction = fraction;
    best = {
      sourceName: path.bankName, balance, directMiles, missing: Math.max(0, required - balance), isTransfer: true,
    };
  }
  return best;
}
