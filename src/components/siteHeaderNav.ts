// Regras puras dos links do menu principal (sem React, testáveis).

const pathOf = (href: string) => href.split("?")[0];
const queryOf = (href: string) => (href.includes("?") ? href.slice(href.indexOf("?") + 1) : "");

function queryMatches(currentSearch: string, expectedQuery: string): boolean {
  if (!expectedQuery) return false;
  const current = new URLSearchParams(currentSearch.startsWith("?") ? currentSearch.slice(1) : currentSearch);
  const expected = new URLSearchParams(expectedQuery);
  for (const [key, value] of expected.entries()) {
    if (current.get(key) !== value) return false;
  }
  return true;
}

/**
 * Link com query para a página já aberta (ex.: "Alertas" → /explorar?telegram=1 estando no Explorar):
 * a navegação client-side do App Router não remonta a página, e o painel lido só ao montar não abriria.
 * Nesses casos o menu usa um <a> comum, com carregamento completo.
 */
export function needsFullNavigation(href: string, path: string): boolean {
  return href.includes("?") && pathOf(href) === path;
}

/**
 * Item atual do menu:
 * - Links com query (ex.: "Alertas" → `/explorar?telegram=1`) ficam ativos quando rota e query coincidem.
 * - Links de seção sem query (ex.: `/explorar`) cedem o destaque quando um link com query da mesma rota está ativo.
 */
export function isCurrentNavLink(
  href: string,
  path: string,
  search = "",
  allHrefs: readonly string[] = [],
): boolean {
  const hrefQuery = queryOf(href);
  if (hrefQuery) {
    return pathOf(href) === path && queryMatches(search, hrefQuery);
  }
  if (!path.startsWith(href)) return false;
  const siblingQueryActive = allHrefs.some(
    (other) => other !== href && other.includes("?") && pathOf(other) === path && queryMatches(search, queryOf(other)),
  );
  return !siblingQueryActive;
}
