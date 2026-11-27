// Ponto de equilíbrio milhas × dinheiro (mesma cabine, passageiros e sentido):
//   teto em milhas = (preço em BRL − taxas do resgate em BRL) × 1.000 ÷ custo do milheiro (R$ por 1.000 milhas)
// É uma simulação honesta sem disponibilidade real: diz até quanto um resgate compensaria, nunca que ele existe.

export type BreakEven =
  /** Vale emitir com milhas se o resgate custar menos que `miles` (+ as taxas consideradas). */
  | { kind: "ceiling"; miles: number }
  /** Milhas sem custo (ganhas): qualquer resgate compensa enquanto as taxas ficam abaixo do preço. */
  | { kind: "always" }
  /** As taxas do resgate já igualam ou passam o preço em dinheiro: milhas nunca compensam. */
  | { kind: "never" };

export function breakEvenMiles(p: { cashBrl: number; taxesBrl: number; cpmBrl: number }): BreakEven | null {
  const valid = (n: number) => Number.isFinite(n) && n >= 0;
  if (!(Number.isFinite(p.cashBrl) && p.cashBrl > 0) || !valid(p.taxesBrl) || !valid(p.cpmBrl)) return null;
  const net = p.cashBrl - p.taxesBrl;
  if (net <= 0) return { kind: "never" };
  if (p.cpmBrl === 0) return { kind: "always" };
  return { kind: "ceiling", miles: Math.floor((net * 1000) / p.cpmBrl) };
}
