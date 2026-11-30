import type { PriceLevel } from "@/core/types";
import { int } from "./format";

// Datas civis (AAAA-MM-DD) formatadas em UTC: o dia da semana não muda com o fuso de quem abre a página.
const dayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const monthFmt = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });

const LEVEL_LABEL: Record<PriceLevel, string> = {
  baixo: "preço baixo",
  normal: "preço normal",
  alto: "preço alto",
  insuficiente: "poucos dados para comparar",
};

function civilDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export interface CalendarDayLabelInput {
  /** Data civil do dia (AAAA-MM-DD). */
  date: string;
  /** Menor preço observado no dia, em reais; null quando não houve preço. */
  lowestAmount: number | null;
  /** Nível do preço frente ao resto do mês; ausente quando o dia não foi classificado. */
  level?: PriceLevel;
  selected: boolean;
  /** Hoje (AAAA-MM-DD), sempre injetado: o rótulo nunca lê o relógio. */
  today: string;
}

/**
 * Nome acessível completo de um dia do calendário de preços, na ordem em que o leitor de tela fala:
 * "quarta-feira, 24 de fevereiro, R$ 1.992, preço baixo, selecionado". O nível vai em texto para a cor
 * não ser a única pista; dia passado ou sem preço diz isso em vez de anunciar um valor.
 */
export function calendarDayLabel({ date, lowestAmount, level, selected, today }: CalendarDayLabelInput): string {
  const parts = [dayFmt.format(civilDate(date))];
  if (date === today) parts.push("hoje");
  if (date < today) parts.push("dia já passou");
  else if (lowestAmount === null) parts.push("sem preço observado");
  else {
    // mesmo arredondamento da célula (CellPrice), para o que se ouve bater com o que se vê
    parts.push(`R$ ${int(Math.round(lowestAmount))}`);
    if (level) parts.push(LEVEL_LABEL[level]);
  }
  if (selected) parts.push("selecionado");
  return parts.join(", ");
}

/** "2027-02" → "fevereiro de 2027" (minúsculas, para compor frases; o título capitaliza). */
export function calendarMonthName(month: string): string {
  return monthFmt.format(civilDate(`${month}-15`));
}

const KEY_STEP: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * Para onde vai o foco quando uma tecla é apertada sobre o dia `from` (índice na lista do mês):
 * ←/→ andam um dia, ↑/↓ uma semana (mesma coluna), Home/End vão ao primeiro/último dia disponível,
 * sempre pulando os indisponíveis. Na borda devolve o próprio `from` (a tecla é consumida para a página
 * não rolar); null = tecla que o botão trata do jeito nativo (Enter, espaço, Tab…).
 */
export function calendarKeyTarget(key: string, from: number, available: readonly boolean[]): number | null {
  if (key === "Home" || key === "End") {
    const edge = key === "Home" ? available.indexOf(true) : available.lastIndexOf(true);
    return edge === -1 ? from : edge;
  }
  const step = KEY_STEP[key];
  if (step === undefined) return null;
  for (let i = from + step; i >= 0 && i < available.length; i += step) {
    if (available[i]) return i;
  }
  return from;
}
