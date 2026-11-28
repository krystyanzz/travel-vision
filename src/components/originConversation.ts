import type { Intent, Parsed, PlaceRef } from "@/core/assistant/parse";
import { normalizeOriginCode } from "./originHelpers";

// Regras puras entre o "Saindo de" e a conversa do assistente: o que fazer quando o
// cliente troca a origem com um pedido aberto, e como manter o seletor e a conversa
// usando a mesma cidade. Nada aqui faz pedido de rede nem toca no navegador.

/** Pedidos de rota em que a frase "e saindo de X" troca só a origem (testado no parser). */
const REASK_INTENTS: ReadonlySet<Intent> = new Set<Intent>(["buscar", "ferias"]);

/** Pedidos que dependem de uma origem (os de rota + "pra onde ir"). */
const ORIGIN_INTENTS: ReadonlySet<Intent> = new Set<Intent>(["buscar", "ferias", "explorar"]);

type OriginContext = Pick<Parsed, "intent" | "origin"> | null | undefined;

export type OriginChangePlan =
  /** só guarda a escolha */
  | { kind: "none" }
  /** manda a frase como continuação da conversa */
  | { kind: "reask"; text: string }
  /** refaz o mesmo pedido já entendido, com a nova origem (sem frase digitada) */
  | { kind: "rebuild"; code: string };

/**
 * Trocar a origem com um pedido aberto refaz a pergunta saindo da nova cidade.
 * "Pra onde ir" não usa a frase: o parser a leria como "férias sem destino" e
 * trocaria a lista de destinos pela pergunta "para onde você quer ir?".
 */
export function originChangePlan(previous: OriginContext, code: string): OriginChangePlan {
  const next = normalizeOriginCode(code);
  if (!previous?.intent || !next || !ORIGIN_INTENTS.has(previous.intent)) return { kind: "none" };
  if (previous.origin?.code === next) return { kind: "none" };
  if (REASK_INTENTS.has(previous.intent)) return { kind: "reask", text: reaskOriginText(next) };
  return { kind: "rebuild", code: next };
}

/** Frase que a conversa mostra (e o assistente entende como continuação) ao trocar a origem. */
export function reaskOriginText(code: string): string {
  return `e saindo de ${code}`;
}

/** Fala do cliente mostrada na conversa quando o pedido é refeito com a nova origem. */
export function rebuildOriginText(origin: PlaceRef): string {
  return `Saindo de ${origin.label}`;
}

/** O mesmo pedido, agora saindo da origem escolhida no "Saindo de" (não altera o original). */
export function withOrigin(previous: Parsed, origin: PlaceRef): Parsed {
  return {
    ...previous,
    origin: { code: origin.code, label: origin.label },
    originFromHome: true,
    missing: previous.missing.filter((m) => m !== "origem"),
    ambiguous: previous.ambiguous.filter((a) => a.field !== "origem"),
  };
}

/**
 * Antes de mandar uma continuação: se a origem do último pedido veio do "Saindo de"
 * e ele mudou (origem trocada com resposta pendente, conversa restaurada depois de
 * trocar a origem em outra página), a continuação passa a sair da origem atual.
 * Origem que o cliente disse na conversa é mantida.
 */
export function previousForHome(previous: Parsed | null, home: string | null): Parsed | null {
  const code = normalizeOriginCode(home);
  if (!previous || !code || !previous.originFromHome || !previous.origin || previous.origin.code === code) return previous;
  return { ...previous, origin: null, originFromHome: false };
}

/**
 * Origem que o cliente disse na conversa (digitando ou respondendo "de onde você sai?"):
 * passa a ser a do "Saindo de", para o seletor nunca mostrar uma cidade e a resposta usar outra.
 */
export function conversationOrigin(parsed: Pick<Parsed, "intent" | "origin" | "originFromHome"> | null | undefined): string | null {
  if (!parsed?.intent || !ORIGIN_INTENTS.has(parsed.intent) || parsed.originFromHome) return null;
  return normalizeOriginCode(parsed.origin?.code);
}

// ---------- texto digitado no campo sem escolher na lista ----------

/**
 * Ao sair do campo sem escolher na lista, só vale um código digitado de propósito
 * (3 letras maiúsculas, "VIX"). "vit", "flo" ou "por" são começo de nome de cidade
 * e não podem virar Vitoria-Gasteiz, FLO ou POR como origem do site todo.
 */
export function typedOriginCode(raw: string): string | null {
  const text = raw.trim();
  return /^[A-Z]{3}$/.test(text) ? text : null;
}

export function unknownOriginText(raw: string): string {
  const text = raw.trim();
  return text ? `Não encontrei “${text}”. Escolha a cidade na lista.` : "Escolha a cidade na lista.";
}
