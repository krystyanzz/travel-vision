// A conversa do assistente rola junto com a página (sem rolagem própria).
// A página só acompanha a última fala quando a pergunta sai e quando a resposta
// dela chega; atualizar os preços da mesma resposta não puxa a página de novo.

/** Muda a cada pergunta nova e quando a resposta dela chega; null sem conversa. */
export function chatTurnKey(messages: ReadonlyArray<{ id: number; pending?: boolean }>): string | null {
  const last = messages[messages.length - 1];
  if (!last) return null;
  return `${last.id}:${last.pending ? "asking" : "answered"}`;
}
