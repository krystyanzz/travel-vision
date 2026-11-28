import { describe, expect, it } from "vitest";
import { chatTurnKey } from "./assistantHelpers";

// A conversa rola com a página (sem rolagem própria). A página só acompanha a conversa
// quando a pergunta sai e quando a resposta dela chega — nunca a cada atualização de preço.

describe("quando a página acompanha a conversa", () => {
  it("sem mensagens não há o que acompanhar", () => {
    expect(chatTurnKey([])).toBeNull();
  });

  it("muda quando a pergunta sai e de novo quando a resposta chega", () => {
    const asking = chatTurnKey([
      { id: 1, pending: false },
      { id: 2, pending: true },
    ]);
    const answered = chatTurnKey([
      { id: 1, pending: false },
      { id: 2, pending: false },
    ]);
    expect(asking).not.toBeNull();
    expect(answered).not.toBeNull();
    expect(asking).not.toBe(answered);
  });

  it("atualização de preços da mesma resposta não puxa a página de novo", () => {
    const first = chatTurnKey([{ id: 4 }, { id: 5, pending: false }]);
    const refreshed = chatTurnKey([{ id: 4 }, { id: 5 }]);
    expect(refreshed).toBe(first);
  });

  it("uma nova pergunta sempre gera outra chave", () => {
    // mesmas condições (duas respostas já chegadas); só o id da última fala muda
    expect(chatTurnKey([{ id: 4 }, { id: 5 }])).not.toBe(chatTurnKey([{ id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }]));
    expect(chatTurnKey([{ id: 6, pending: true }])).not.toBe(chatTurnKey([{ id: 8, pending: true }]));
  });
});
