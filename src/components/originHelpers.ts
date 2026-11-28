import type { Parsed } from "@/core/assistant/parse";

// Regras puras do "Saindo de": origem lembrada, texto do controle, pedido de
// localização (só depois do clique) e quando refazer a pergunta com a nova origem.
// Nada aqui toca em window/navigator: quem chama injeta armazenamento, posição e fetch.
// LGPD: só o código do aeroporto fica no navegador; as coordenadas são arredondadas
// (~10 km) antes de sair dele, servem só para achar o aeroporto e não são guardadas.

export const ORIGIN_STORAGE_KEY = "tv:origem";

const IATA = /^[A-Z]{3}$/;

/** Código IATA em maiúsculas, ou null se não for um código de aeroporto. */
export function normalizeOriginCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return IATA.test(code) ? code : null;
}

/** Última origem escolhida neste navegador; nunca inventa uma. */
export function readRememberedOrigin(store: Pick<Storage, "getItem"> | null | undefined): string | null {
  if (!store) return null;
  try {
    return normalizeOriginCode(store.getItem(ORIGIN_STORAGE_KEY));
  } catch {
    return null; // aba anônima ou armazenamento bloqueado
  }
}

/** Guarda a origem; devolve false se o código for inválido ou o navegador não deixar. */
export function writeRememberedOrigin(store: Pick<Storage, "setItem"> | null | undefined, code: string): boolean {
  const valid = normalizeOriginCode(code);
  if (!store || !valid) return false;
  try {
    store.setItem(ORIGIN_STORAGE_KEY, valid);
    return true;
  } catch {
    return false;
  }
}

// ---------- texto do controle ----------

export interface OriginControlText {
  label: string;
  placeholder: string;
  /** "full": botão com texto; "icon": atalho só com ícone (com aria-label); "none": sem localização no navegador. */
  locate: "full" | "icon" | "none";
  locateLabel: string;
}

export function originControlText(input: { code: string | null; canLocate: boolean; locating?: boolean }): OriginControlText {
  const hasOrigin = normalizeOriginCode(input.code) !== null;
  return {
    label: "Saindo de",
    placeholder: hasOrigin ? "Cidade ou aeroporto" : "Escolha de onde você sai",
    locate: !input.canLocate ? "none" : hasOrigin ? "icon" : "full",
    locateLabel: input.locating ? "Localizando…" : "Usar minha localização",
  };
}

// ---------- "Usar minha localização" ----------

export type LocateOutcome =
  | { status: "found"; code: string; label: string }
  | { status: "denied" | "unsupported" | "unavailable" | "not_found" | "failed" };

export type LocateState = { status: "idle" } | { status: "locating" } | LocateOutcome;

export interface LocateDeps {
  /** Pede a posição ao navegador; rejeita com { code } (1 = permissão negada). */
  getPosition: () => Promise<{ latitude: number; longitude: number }>;
  /** GET no nosso próprio app; rejeita em falha de rede ou resposta não OK. */
  fetchJson: (path: string) => Promise<unknown>;
  /** Resolve quando for hora de desistir (pedido de permissão ignorado, sinal fraco). */
  giveUp?: () => Promise<void>;
}

/** ~10 km: suficiente para achar o aeroporto, sem expor o endereço. */
const roundCoordinate = (n: number) => Math.round(n * 10) / 10;

const errorCode = (e: unknown) => (typeof e === "object" && e !== null && "code" in e ? (e as { code: unknown }).code : null);

export async function findNearestAirport(deps: LocateDeps): Promise<LocateOutcome> {
  type Race = { kind: "position"; latitude: number; longitude: number } | { kind: "timeout" };
  let race: Race;
  try {
    const position = deps.getPosition().then((p): Race => ({ kind: "position", latitude: p.latitude, longitude: p.longitude }));
    race = await (deps.giveUp ? Promise.race([position, deps.giveUp().then((): Race => ({ kind: "timeout" }))]) : position);
  } catch (e) {
    return { status: errorCode(e) === 1 ? "denied" : "unavailable" };
  }
  if (race.kind === "timeout") return { status: "unavailable" };
  const lat = roundCoordinate(race.latitude);
  const lon = roundCoordinate(race.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { status: "unavailable" };

  let data: unknown;
  try {
    data = await deps.fetchJson(`/api/aeroportos?perto=${lat},${lon}`);
  } catch {
    return { status: "failed" };
  }
  const place = typeof data === "object" && data !== null ? (data as { code?: unknown; city?: unknown }) : null;
  const code = normalizeOriginCode(place?.code);
  if (!code) return { status: "not_found" };
  const city = typeof place?.city === "string" && place.city.trim() ? place.city.trim() : null;
  return { status: "found", code, label: city ? `${city} (${code})` : code };
}

const NEXT_STEP = "escolha a cidade na lista.";

/** Mensagem do campo de status; "visible: false" fica só para leitor de tela. */
export function locateStatusText(state: LocateState): { text: string; visible: boolean } {
  switch (state.status) {
    case "idle":
      return { text: "", visible: false };
    case "locating":
      return { text: "Procurando o aeroporto mais perto de você…", visible: true };
    case "found":
      return { text: `Pronto: saindo de ${state.label}.`, visible: false };
    case "denied":
      return { text: `Sem permissão para ver sua localização. Libere no navegador ou ${NEXT_STEP}`, visible: true };
    case "unsupported":
      return { text: `Este navegador não informa a localização. Por favor, ${NEXT_STEP}`, visible: true };
    case "unavailable":
      return { text: `Não consegui ver sua localização agora. Tente de novo ou ${NEXT_STEP}`, visible: true };
    case "not_found":
      return { text: `Não achei aeroporto perto de você. Por favor, ${NEXT_STEP}`, visible: true };
    case "failed":
      return { text: `Não consegui achar o aeroporto mais perto agora. Tente de novo ou ${NEXT_STEP}`, visible: true };
  }
}

// ---------- conversa ----------

const ROUTE_INTENTS: ReadonlySet<string> = new Set(["buscar", "ferias", "explorar"]);

/** Trocar a origem com uma busca aberta na conversa refaz a pergunta saindo da nova cidade. */
export function shouldReaskForOrigin(previous: Pick<Parsed, "intent" | "origin"> | null | undefined, code: string): boolean {
  const next = normalizeOriginCode(code);
  if (!previous?.intent || !next || !ROUTE_INTENTS.has(previous.intent)) return false;
  return previous.origin?.code !== next;
}

/** Frase que a conversa mostra (e o assistente entende como continuação) ao trocar a origem. */
export function reaskOriginText(code: string): string {
  return `e saindo de ${code}`;
}
