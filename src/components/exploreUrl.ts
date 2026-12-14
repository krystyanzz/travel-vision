// Chaves que pertencem aos filtros do monitor de ofertas (buildExploreSearchParams). As demais
// (de = origem da malha, telegram = painel aberto) e a âncora (#mapa) pertencem a outras partes da página.
const MONITOR_KEYS = [
  "origins", "destinations", "departFrom", "departTo", "cabin", "mode", "programs", "directOnly", "userCpmCostBrl", "minSeats", "maxMiles",
  "minDealScore", "verdict", "simulateError", "cursor", "limit",
];

/** URL do Explorar depois de aplicar filtros: troca só o que é do monitor e preserva o resto do estado da página. */
export function exploreUrl(p: { search: string; hash: string; filters: URLSearchParams; telegramOpen: boolean }): string {
  const params = new URLSearchParams(p.search);
  for (const key of MONITOR_KEYS) params.delete(key);
  p.filters.forEach((value, key) => params.set(key, value));
  if (p.telegramOpen) params.set("telegram", "1");
  else params.delete("telegram");
  const qs = params.toString();
  return `/explorar${qs ? `?${qs}` : ""}${p.hash}`;
}
