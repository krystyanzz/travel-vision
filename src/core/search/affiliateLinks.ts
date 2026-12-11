import {
  bookingAffiliateTarget,
  resolveDirectPurchaseFallback,
  type BrazilianBookingInput,
  type BrazilianPartnerAction,
} from "./brazilBookingLinks";

/**
 * Camada de links de afiliado (Skyscanner via Impact.com, Decolar, Travelpayouts marker/SubID).
 * Funções puras: nunca leem `process.env` diretamente (o servidor injeta as variáveis) e nunca usam `NEXT_PUBLIC_`.
 * Sem variáveis configuradas, o comportamento brasileiro (cia direta → Decolar → Skyscanner BR) é preservado 100%.
 */
export interface AffiliateEnv {
  SKYSCANNER_AFFILIATE_BASE_URL?: string;
  DECOLAR_AFFILIATE_BASE_URL?: string;
}

const URL_PLACEHOLDER = "{url}";
/** Marcador neutro (somente `[a-z0-9_]`) que substitui `{url}` para validar o template com o parser real de `URL`. */
const PLACEHOLDER_PROBE = "tv_affiliate_target_probe";
const MAX_TEMPLATE_LENGTH = 2048;
const MAX_WRAPPED_LENGTH = 8192;
const SUB_ID = /^[A-Za-z0-9_-]{1,32}$/;
const MARKER = /^[A-Za-z0-9_.-]{1,64}$/;
/** Hostname DNS válido (sem IP literal, sem `localhost`, com TLD alfabético). */
const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Sufixos de redes internas/privadas ou reservados (RFC 6761/6762/8375 e convenções corporativas), nunca públicos. */
const INTERNAL_SUFFIXES = new Set([
  "local", "localhost", "localdomain", "internal", "intranet", "private", "lan", "home", "corp", "arpa",
  "test", "invalid", "example", "onion", "home.arpa",
]);

function isInternalHostname(hostname: string): boolean {
  const labels = hostname.split(".");
  return INTERNAL_SUFFIXES.has(labels.at(-1) ?? "") || INTERNAL_SUFFIXES.has(labels.slice(-2).join("."));
}

/** Valida uma URL absoluta estritamente `https:` em host público, sem credenciais nem porta customizada. */
export function parseStrictHttpsUrl(raw: string | null | undefined): URL | null {
  const value = raw?.trim();
  if (!value || value.length > MAX_WRAPPED_LENGTH || /[\s\u0000-\u001f\u007f\\]/.test(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || (parsed.port && parsed.port !== "443")) return null;
  if (!value.toLowerCase().startsWith("https://")) return null;
  if (!HOSTNAME.test(parsed.hostname) || isInternalHostname(parsed.hostname)) return null;
  return parsed;
}

/**
 * Embrulha `targetUrl` num link de rastreamento de afiliado.
 * - Template com `{url}` (exatamente uma vez, dentro da query string): substitui pelo destino codificado.
 * - Base sem `{url}` (ex.: Impact `https://skyscanner.pxf.io/c/1/2/3`): define a query `u=<destino codificado>`.
 * Retorna `null` quando o template ou o destino não são HTTPS estritos — o chamador mantém o link original.
 */
export function wrapAffiliateUrl(targetUrl: string, templateOrBase: string | null | undefined): string | null {
  const target = parseStrictHttpsUrl(targetUrl);
  const template = templateOrBase?.trim();
  if (!target || !template || template.length > MAX_TEMPLATE_LENGTH) return null;

  const placeholders = template.split(URL_PLACEHOLDER).length - 1;
  let wrapped: string;
  if (placeholders === 0) {
    const base = parseStrictHttpsUrl(template);
    if (!base) return null;
    base.hash = "";
    base.searchParams.set("u", target.toString());
    wrapped = base.toString();
  } else {
    if (placeholders !== 1 || template.toLowerCase().includes(PLACEHOLDER_PROBE)) return null;
    const param = placeholderQueryParam(template);
    if (!param) return null;
    wrapped = template.replace(URL_PLACEHOLDER, encodeURIComponent(target.toString()));
    // O destino precisa ter chegado inteiro e só ao parâmetro esperado da query.
    const final = parseStrictHttpsUrl(wrapped);
    if (!final || final.searchParams.getAll(param.name).length !== 1 || final.searchParams.get(param.name) !== target.toString()) return null;
  }

  // Defesa em profundidade: o resultado precisa continuar HTTPS e no mesmo host do template (sem open redirect).
  const final = parseStrictHttpsUrl(wrapped);
  const templateHost = parseStrictHttpsUrl(template.split(URL_PLACEHOLDER).join(PLACEHOLDER_PROBE))?.hostname;
  return final && final.hostname === templateHost ? final.toString() : null;
}

/**
 * Valida com o parser real de `URL` que `{url}` aparece exclusivamente como **valor inteiro** de um único parâmetro
 * da query (ex.: `?u={url}`): nunca no host, path, nome de parâmetro, como parte de outro valor ou no fragmento `#`.
 */
function placeholderQueryParam(template: string): { name: string } | null {
  const probe = parseStrictHttpsUrl(template.replace(URL_PLACEHOLDER, PLACEHOLDER_PROBE));
  if (!probe) return null;
  const outsideQuery = [probe.hostname, probe.pathname, probe.hash].some(part => part.toLowerCase().includes(PLACEHOLDER_PROBE));
  if (outsideQuery) return null;
  const matches = [...probe.searchParams.entries()].filter(([name, value]) =>
    name.toLowerCase().includes(PLACEHOLDER_PROBE) || value.toLowerCase().includes(PLACEHOLDER_PROBE));
  if (matches.length !== 1) return null;
  const [name, value] = matches[0];
  if (value !== PLACEHOLDER_PROBE || name.toLowerCase().includes(PLACEHOLDER_PROBE)) return null;
  // O nome do parâmetro precisa ser único na query, para o destino não se confundir com outro valor.
  return probe.searchParams.getAll(name).length === 1 ? { name } : null;
}

/** Aplica o rastreamento de afiliado só a Skyscanner BR e Decolar; links diretos de companhias aéreas ficam intactos. */
export function applyAffiliateTracking(action: BrazilianPartnerAction, env: AffiliateEnv = {}): BrazilianPartnerAction {
  const target = bookingAffiliateTarget(action.url);
  const template = target === "skyscanner" ? env.SKYSCANNER_AFFILIATE_BASE_URL
    : target === "decolar" ? env.DECOLAR_AFFILIATE_BASE_URL : undefined;
  if (!template?.trim()) return action;
  const wrapped = wrapAffiliateUrl(action.url, template);
  return wrapped ? { ...action, url: wrapped } : action;
}

/**
 * Resolve o link de saída (servidor): mesma prioridade brasileira de `resolveDirectPurchaseFallback`
 * (cia direta → Decolar → Skyscanner BR) com o wrapper de afiliado aplicado quando configurado e válido.
 */
export function resolveOutboundBookingUrl(input: BrazilianBookingInput, env: AffiliateEnv = {}): BrazilianPartnerAction {
  return applyAffiliateTracking(resolveDirectPurchaseFallback(input), env);
}

/** SubID limpo (`[a-zA-Z0-9_-]{1,32}`) ou `undefined` quando ausente/inválido. */
export function sanitizeAffiliateSubId(raw: string | null | undefined): string | undefined {
  const value = raw?.trim();
  return value && SUB_ID.test(value) ? value : undefined;
}

/**
 * Valor do parâmetro `marker` da Travelpayouts: `ID` ou `ID.SubID` (formato documentado de SubID).
 * Marker inválido retorna `undefined` (o link segue sem rastreamento, nunca quebrado).
 */
export function travelpayoutsMarkerValue(marker: string | null | undefined, subId?: string | null): string | undefined {
  const cleanMarker = marker?.trim();
  if (!cleanMarker || !MARKER.test(cleanMarker)) return undefined;
  const cleanSubId = sanitizeAffiliateSubId(subId);
  // Marker que já traz SubID (`ID.sub`) é respeitado como veio da configuração.
  return cleanSubId && !cleanMarker.includes(".") ? `${cleanMarker}.${cleanSubId}` : cleanMarker;
}
