export type MobileTabId = "home" | "busca" | "explorar" | "ferias" | "mais";

/**
 * Determina qual aba da barra inferior mobile deve ficar ativa para o pathname atual.
 * Destinos secundários (/simulador, /carteira, /radar, /privacidade) destacam "mais".
 */
export function activeMobileTab(pathname: string): MobileTabId {
  if (pathname === "/" || pathname === "") return "home";
  if (pathname === "/busca" || pathname.startsWith("/busca/")) return "busca";
  if (pathname === "/explorar" || pathname.startsWith("/explorar/")) return "explorar";
  if (pathname === "/ferias" || pathname.startsWith("/ferias/")) return "ferias";
  return "mais";
}
