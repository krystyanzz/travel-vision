import { daysBetween, type FlexDay, type FlexMonth, type FlexResult, type FlexWindow } from "@/core/flex/engine";
import { MAX_DAYS } from "@/core/flex/query";

/** Estado explícito da coleta em segundo plano (antes era inferido pela pontuação da frase). */
export type CollectState = "idle" | "running" | "done" | "error";

const MIN_GAP_DAYS = 3;

/** Enquanto a coleta inicial ainda está buscando sem janelas em cache, mostra carregamento em vez de erro/vazio. */
export function isInitialFlexLoading(hasWindows: boolean, state: CollectState): boolean {
  return !hasWindows && state === "running";
}

/** Explicação do estado vazio de acordo com o que está acontecendo de verdade, não com a capacidade de coletar. */
export function emptyWindowHint(state: CollectState, onDemand: boolean): string {
  if (!onDemand) return "Nenhuma fonte de preço está disponível agora.";
  if (state === "running") return "Estamos consultando as fontes agora; os preços aparecem aqui assim que chegarem.";
  if (state === "error") return "Não conseguimos consultar as fontes agora. Tente de novo ou consulte um mês no gráfico abaixo.";
  return "Os meses sem preço podem ser consultados um a um no gráfico abaixo.";
}

/** Ajusta mínimo/máximo de dias dentro de [1, MAX_DAYS], mantendo mínimo <= máximo. */
export function clampDayRange(
  current: { minDays: number; maxDays: number },
  field: "min" | "max",
  nextValue: number,
): { minDays: number; maxDays: number } {
  const clamped = Math.max(1, Math.min(MAX_DAYS, Math.round(nextValue)));
  if (field === "min") {
    return { minDays: clamped, maxDays: Math.max(clamped, current.maxDays) };
  }
  return { minDays: Math.min(clamped, current.minDays), maxDays: clamped };
}

/** Sanitiza `min` e `max` vindos da URL para inteiros válidos em [1, MAX_DAYS], nunca NaN. */
export function parseBoundedDays(
  rawMin: string | null | undefined,
  rawMax: string | null | undefined,
  fallbackMin = 14,
  fallbackMax = 21,
): { minDays: number; maxDays: number } {
  const parsedMin = rawMin != null && /^\d+$/.test(rawMin.trim()) ? Number.parseInt(rawMin.trim(), 10) : fallbackMin;
  const parsedMax = rawMax != null && /^\d+$/.test(rawMax.trim()) ? Number.parseInt(rawMax.trim(), 10) : fallbackMax;
  const minDays = Math.max(1, Math.min(MAX_DAYS, parsedMin));
  const maxDays = Math.max(minDays, Math.min(MAX_DAYS, parsedMax));
  return { minDays, maxDays };
}

function pickBetterDay(prev: FlexDay | undefined, next: FlexDay): FlexDay {
  if (!prev || !prev.best) return next;
  if (!next.best) return prev;
  const sameOffer =
    prev.best.departDate === next.best.departDate &&
    prev.best.returnDate === next.best.returnDate &&
    prev.best.ticket === next.best.ticket &&
    prev.best.sources.join("+") === next.best.sources.join("+");
  if (sameOffer && next.best.observedAt >= prev.best.observedAt) return next;
  if (next.best.observedAt > prev.best.observedAt) return next;
  return next.best.totalBrl <= prev.best.totalBrl ? next : prev;
}

/**
 * Mescla dois resultados do mesmo período de Férias flexíveis.
 * Em serverless, consultar um único mês pode cair numa instância limpa sem os meses
 * anteriores em /tmp; mesclar preserva o que já foi encontrado e incorpora os preços novos.
 */
export function mergeFlexResults<T extends FlexResult>(prev: T | null, next: T): T {
  if (!prev) return next;
  if (
    prev.query.origin !== next.query.origin ||
    prev.query.destination !== next.query.destination ||
    prev.query.fromMonth !== next.query.fromMonth ||
    prev.query.toMonth !== next.query.toMonth ||
    prev.query.minDays !== next.query.minDays ||
    prev.query.maxDays !== next.query.maxDays
  ) {
    return next;
  }

  const prevByDate = new Map(prev.days.map((d) => [d.date, d]));
  const days: FlexDay[] = next.days.map((d) => pickBetterDay(prevByDate.get(d.date), d));

  const months: FlexMonth[] = next.months.map((m) => {
    const md = days.filter((d) => d.date.startsWith(m.month));
    const open = md.filter((d) => d.status === "ok" || d.status === "sem_dado");
    const withPrice = md.filter((d) => d.status === "ok" && d.best);
    const best = withPrice.reduce<FlexWindow | null>(
      (acc, d) => (!acc || d.best!.totalBrl < acc.totalBrl ? d.best : acc),
      null,
    );
    const status: FlexMonth["status"] = withPrice.length
      ? "ok"
      : md.every((d) => d.status === "passado")
        ? "passado"
        : md.every((d) => d.status === "ainda_nao_a_venda" || d.status === "passado")
          ? "ainda_nao_a_venda"
          : "sem_dado";
    return {
      month: m.month,
      status,
      best,
      coverage: open.length ? Math.round((withPrice.length / open.length) * 100) / 100 : 0,
    };
  });

  const ranked = days
    .filter((d) => d.best)
    .map((d) => d.best!)
    .sort((a, b) => a.totalBrl - b.totalBrl);
  const windows: FlexWindow[] = [];
  for (const w of ranked) {
    if (windows.some((x) => Math.abs(daysBetween(x.departDate, w.departDate)) < MIN_GAP_DAYS)) continue;
    windows.push(w);
    if (windows.length === 5) break;
  }

  const open = days.filter((d) => d.status === "ok" || d.status === "sem_dado");
  const withPrice = days.filter((d) => d.status === "ok");
  const coverage = open.length ? Math.round((withPrice.length / open.length) * 100) / 100 : 0;

  return {
    ...next,
    days,
    months,
    windows,
    coverage,
  };
}
