const brlFmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const brl2Fmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const intFmt = new Intl.NumberFormat("pt-BR");
const decimalInputFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2, useGrouping: false });

export const brl = (n: number) => brlFmt.format(n);
export const brl2 = (n: number) => brl2Fmt.format(n);
export const int = (n: number) => intFmt.format(n);
/** Dia de hoje no calendário local do viajante (AAAA-MM-DD). `toISOString()` daria o dia em UTC, já "amanhã" às 21h no Brasil. */
export function localCivilDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Valor calculado que o cliente pode editar: vírgula decimal e sem ponto de milhar ("19,44"). */
export const toDecimalInput = (n: number) => decimalInputFmt.format(n);

/**
 * Lê o número como o brasileiro digita ("70.000", "19,44", "1.050,50"). Vazio, texto ou negativo → null,
 * para a tela pedir o dado em vez de calcular com zero.
 */
export function parseDecimalInput(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const normalized = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized);
}

export function time(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function duration(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

export function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
}
