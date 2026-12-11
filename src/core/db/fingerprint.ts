import { createHash } from "node:crypto";
import type { Money, NormalizedFare } from "../contracts";

/**
 * Fingerprint determinístico único compartilhado entre MonitoringWorker e LiveSearchCoordinator
 * para evitar duplicação silenciosa da mesma oferta em `fare_snapshots`.
 */
export function offerFingerprint(fare: NormalizedFare): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        fare.providerId,
        fare.kind,
        fare.isSynthetic,
        fare.origin,
        fare.destination,
        fare.cabin,
        fare.departDate,
        fare.returnDate ?? "",
        fare.kind === "award" ? fare.program : "",
        fare.sourceKey,
      ]),
    )
    .digest("hex");
}

/**
 * Compara dois valores monetários somente na mesma moeda (sem PTAX não há conversão).
 * Retorna `undefined` quando não são comparáveis (moedas diferentes, valor ausente ou não finito).
 */
function compareMoney(a: Money | undefined, b: Money | undefined): number | undefined {
  if (!a || !b || a.currency !== b.currency || !Number.isFinite(a.amount) || !Number.isFinite(b.amount)) return undefined;
  return a.amount - b.amount;
}

/** Diferença de preço entre duas versões da mesma oferta (`< 0`: `a` é mais barata); `undefined` quando incomparável. */
function comparePrice(a: NormalizedFare, b: NormalizedFare): number | undefined {
  if (a.kind === "cash" && b.kind === "cash") return compareMoney(a.price, b.price);
  if (a.kind === "award" && b.kind === "award") {
    if (a.miles !== b.miles) return a.miles - b.miles;
    // Mesmas milhas: menor taxa vence, apenas quando as duas taxas existem na mesma moeda.
    return compareMoney(a.taxes, b.taxes);
  }
  return undefined;
}

/**
 * Regra única de escolha entre duas versões do mesmo fingerprint (dedupe em memória e última defesa do upsert PG):
 * 1) menor preço comparável (dinheiro na mesma moeda; milhas e, no empate, menor taxa na mesma moeda);
 * 2) empate ou incomparável (moedas diferentes sem PTAX): a observada mais recentemente;
 * 3) mesmo instante: a que tem deep link.
 */
export function isPreferredOffer(candidate: NormalizedFare, current: NormalizedFare): boolean {
  const delta = comparePrice(candidate, current);
  if (delta !== undefined && delta !== 0) return delta < 0;
  if (candidate.observedAt !== current.observedAt) return candidate.observedAt > current.observedAt;
  return Boolean(candidate.deepLink) && !current.deepLink;
}

/**
 * Deduplica ofertas por fingerprint segundo `isPreferredOffer`. Obrigatório antes de qualquer lote enviado ao
 * `INSERT ... ON CONFLICT DO UPDATE` do PostgreSQL, que falha quando o mesmo `offer_fingerprint` aparece duas vezes
 * no mesmo comando. A saída é ordenada por fingerprint (upsert em ordem determinística evita deadlocks entre workers).
 */
export function dedupeFaresByFingerprint<T extends NormalizedFare>(fares: readonly T[]): {
  fares: { fingerprint: string; fare: T }[];
  dropped: number;
} {
  const best = new Map<string, T>();
  for (const fare of fares) {
    const key = offerFingerprint(fare);
    const current = best.get(key);
    if (!current || isPreferredOffer(fare, current)) best.set(key, fare);
  }
  return {
    fares: [...best.entries()].map(([fingerprint, fare]) => ({ fingerprint, fare }))
      .sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0)),
    dropped: fares.length - best.size,
  };
}
