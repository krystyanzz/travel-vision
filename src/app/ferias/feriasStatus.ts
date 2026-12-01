/** Estado explícito da coleta em segundo plano (antes era inferido pela pontuação da frase). */
export type CollectState = "idle" | "running" | "done" | "error";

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
