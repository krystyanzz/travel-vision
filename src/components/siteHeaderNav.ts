// Regras puras dos links do menu principal (sem React, testáveis).

const pathOf = (href: string) => href.split("?")[0];

/**
 * Link com query para a página já aberta (ex.: "Alertas" → /explorar?telegram=1 estando no Explorar):
 * a navegação client-side do App Router não remonta a página, e o painel lido só ao montar não abriria.
 * Nesses casos o menu usa um <a> comum, com carregamento completo.
 */
export function needsFullNavigation(href: string, path: string): boolean {
  return href.includes("?") && pathOf(href) === path;
}

/** Item atual do menu: só links de seção (os com query, como "Alertas", nunca recebem aria-current). */
export function isCurrentNavLink(href: string, path: string): boolean {
  return !href.includes("?") && path.startsWith(href);
}
