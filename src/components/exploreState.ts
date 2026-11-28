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

/** Cidade com vários aeroportos (SAO, RIO, BHZ...) e o aeroporto principal dela. */
export interface MetroOrigin {
  city: string;
  airport: string;
}
export type MetroOrigins = Readonly<Record<string, MetroOrigin>>;

/**
 * Aeroporto principal de cada código de cidade (o 1º da lista em METRO_AREAS). A página monta isto
 * no servidor e passa aos componentes: a base de aeroportos inteira não vai para o navegador.
 */
export function metroOriginsFrom(areas: Readonly<Record<string, { city: string; airports: readonly string[] }>>): MetroOrigins {
  const out: Record<string, MetroOrigin> = {};
  for (const [code, area] of Object.entries(areas)) {
    const main = area.airports[0];
    if (main) out[code] = { city: area.city, airport: main };
  }
  return out;
}

/** Origem aplicada pelo navegador. `city` vem preenchida quando a busca lembrada era de uma cidade inteira. */
export interface RememberedOrigin {
  airport: string;
  city: string | null;
}

/**
 * A busca grava código de cidade (SAO, RIO, BHZ) com frequência, mas ofertas e malha só aceitam
 * aeroporto: a cidade vira o aeroporto principal dela (uma origem só, sem misturar).
 */
function resolveRememberedOrigin(raw: string | null, metros: MetroOrigins): RememberedOrigin | null {
  const code = iataOrNull(raw);
  if (code === null) return null;
  const metro = Object.prototype.hasOwnProperty.call(metros, code) ? metros[code] : undefined;
  return metro ? { airport: metro.airport, city: metro.city } : { airport: code, city: null };
}

/**
 * Origem inicial do monitor. Quando a URL já define `origins`, ela manda; sem isso, entra só a
 * última origem buscada (uma, sem misturar com outras), a menos que o cliente já a tenha tirado
 * nesta sessão. `null` = não aplicar nada.
 */
export function defaultMonitorOrigin(p: {
  urlOrigins: string | null;
  remembered: string | null;
  metros: MetroOrigins;
  dismissed?: boolean;
}): RememberedOrigin | null {
  if (p.urlOrigins !== null || p.dismissed) return null;
  return resolveRememberedOrigin(p.remembered, p.metros);
}

/** Dica ao lado do chip da origem automática. */
export function originHint(origin: RememberedOrigin): string {
  return origin.city ? `Aeroporto principal de ${origin.city}, cidade da sua última busca` : "Origem da sua última busca";
}

/**
 * A consulta recusou a origem aplicada sozinha (código que a base não conhece): ela sai e o
 * monitor volta a mostrar todas as origens, em vez de um erro que o cliente não causou.
 */
export function autoOriginRejected(p: { errorCode: string | null; origins: string[]; autoOrigin: string | null }): boolean {
  return p.errorCode === "VALIDATION_ERROR" && p.autoOrigin !== null && p.origins.length === 1 && p.origins[0] === p.autoOrigin;
}

/** Marca (só nesta sessão do navegador) que o cliente tirou ou trocou a origem automática. */
export const ORIGIN_DISMISSED_KEY = "tv:explorar-origem-retirada";

export function readOriginDismissed(storage: () => Pick<Storage, "getItem"> = () => window.sessionStorage): boolean {
  try {
    return storage().getItem(ORIGIN_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberOriginDismissed(storage: () => Pick<Storage, "setItem"> = () => window.sessionStorage): void {
  try {
    storage().setItem(ORIGIN_DISMISSED_KEY, "1");
  } catch {
    // armazenamento bloqueado: a origem volta ao recarregar, sem quebrar a página
  }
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

/** Sem ?de=, a malha abre na última origem buscada (cidade vira o aeroporto principal) ou no padrão. */
export function routeMapDefaultOrigin(remembered: string | null, metros: MetroOrigins, fallback: string): string {
  return resolveRememberedOrigin(remembered, metros)?.airport ?? fallback;
}

/**
 * A malha não conhece a origem que veio da memória do navegador: abre no padrão em vez de mostrar
 * um erro que o cliente não causou. Origem escolhida pelo cliente mantém a mensagem. `null` = não trocar.
 */
export function routeMapRecoveryOrigin(p: { status: number; origin: string; fromMemory: boolean; fallback: string }): string | null {
  const unknownAirport = p.status === 400 || p.status === 404;
  return unknownAirport && p.fromMemory && p.origin !== p.fallback ? p.fallback : null;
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
  if (status === 503) {
    // não está ligada neste ambiente: repetir não adiantaria
    return { message: "A malha aérea não está disponível no momento. As ofertas e referências acima continuam valendo.", canRetry: false };
  }
  return { message: "A malha aérea não carregou agora. Tente de novo em alguns minutos.", canRetry: true };
}
