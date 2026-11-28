import { buildExploreSearchParams, type ExploreFilters } from "@/lib/exploreApi";

// Regras puras do Explorar: origem padrão do monitor, paginação por cursor e seções sob demanda.
// Sem React nem navegador aqui: o componente lê localStorage/hash em efeito e passa os valores.

/** Mesma chave que `rememberOrigin` (useHomeAirport) grava a cada busca. */
export const REMEMBERED_ORIGIN_KEY = "tv:origem";

const IATA = /^[A-Z]{3}$/;

function iataOrNull(raw: string | null | undefined): string | null {
  const code = raw?.trim().toUpperCase() ?? "";
  return IATA.test(code) ? code : null;
}

/** Última origem buscada neste navegador. Nunca lança (modo privado, armazenamento bloqueado). */
export function readRememberedOrigin(
  storage: () => Pick<Storage, "getItem"> = () => window.localStorage,
): string | null {
  try {
    return iataOrNull(storage().getItem(REMEMBERED_ORIGIN_KEY));
  } catch {
    return null;
  }
}

/**
 * Origem inicial do monitor. Quando a URL já define `origins`, ela manda; sem isso, entra só a
 * última origem buscada (uma, sem misturar com outras). `null` = não aplicar nada.
 */
export function defaultMonitorOrigin(p: { urlOrigins: string | null; remembered: string | null }): string | null {
  if (p.urlOrigins !== null) return null;
  return iataOrNull(p.remembered);
}

/**
 * Filtros que vão para a URL. A origem aplicada sozinha pelo navegador fica só neste aparelho:
 * não entra em link compartilhado e volta da memória do navegador ao recarregar.
 */
export function filtersForUrl<T extends { origins: string[] }>(filters: T, autoOrigin: string | null): T {
  const onlyAuto = autoOrigin !== null && filters.origins.length === 1 && filters.origins[0] === autoOrigin;
  return onlyAuto ? { ...filters, origins: [] } : filters;
}

/** Chave dos filtros que geraram uma página de ofertas (sem o cursor). */
export function exploreFiltersKey(filters: ExploreFilters): string {
  return buildExploreSearchParams({ ...filters, cursor: null }).toString();
}

export interface NextPage {
  filtersKey: string;
  cursor: string;
}

/** Próxima página só quando a resposta traz cursor; guardada com os filtros que a geraram. */
export function nextPageFrom(
  pagination: { hasMore: boolean; nextCursor: string | null } | null | undefined,
  filtersKey: string,
): NextPage | null {
  return pagination?.hasMore && pagination.nextCursor ? { filtersKey, cursor: pagination.nextCursor } : null;
}

/** Cursor do "Carregar mais": some quando os filtros mudam (cursor antigo nunca vai com filtros novos). */
export function cursorForFilters(page: NextPage | null, filtersKey: string): string | null {
  return page !== null && page.filtersKey === filtersKey ? page.cursor : null;
}

/** A âncora da URL (#mapa, #parceiros) pede esta seção aberta. */
export function hashOpensSection(hash: string, sectionId: string): boolean {
  let target = hash.startsWith("#") ? hash.slice(1) : hash;
  try {
    target = decodeURIComponent(target);
  } catch {
    // âncora malformada: compara como veio
  }
  return target !== "" && target === sectionId;
}

/** Origem da malha vinda da URL (?de=GRU dos hubs e da busca), já validada. */
export function routeMapOriginParam(raw: string | null | undefined): string | null {
  return iataOrNull(raw);
}

/** Mensagem ao cliente quando a malha não carrega: sem detalhe de bastidor e sempre com o que fazer. */
export function routeMapErrorMessage(status: number, retryAfterSec: number | null = null): { message: string; canRetry: boolean } {
  if (status === 400 || status === 404) {
    return { message: "Não encontramos esse aeroporto. Escolha outro na lista.", canRetry: false };
  }
  if (status === 429) {
    if (retryAfterSec !== null && retryAfterSec <= 120) {
      return { message: "Muitas consultas em pouco tempo. Tente de novo em instantes.", canRetry: true };
    }
    return {
      message: "Hoje não conseguimos consultar novos aeroportos. Os já consultados continuam disponíveis; tente este de novo amanhã.",
      canRetry: false,
    };
  }
  return { message: "A malha aérea não carregou agora. Tente de novo em alguns minutos.", canRetry: true };
}
