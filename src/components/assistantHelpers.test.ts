import { describe, expect, it } from "vitest";
import { parse } from "@/core/assistant/parse";
import {
  ASSISTANT_EXAMPLE_POOLS,
  assistantInlineChoices,
  chatTurnKey,
  DEFAULT_ASSISTANT_EXAMPLES,
  pickAssistantExamples,
} from "./assistantHelpers";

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

describe("chips de exemplo do assistente", () => {
  it("padrão inicial não repete Lisboa e cobre milhas, mês mais barato e doméstico", () => {
    expect(DEFAULT_ASSISTANT_EXAMPLES).toEqual([
      "Milhas pra Lisboa em dezembro",
      "Mês mais barato pra Orlando",
      "Recife em novembro até R$ 900",
    ]);
    expect(DEFAULT_ASSISTANT_EXAMPLES.filter((e) => e.toLowerCase().includes("lisboa"))).toHaveLength(1);
  });

  it("sorteia 3 sugestões distintas respeitando as 3 categorias", () => {
    const first = pickAssistantExamples(() => 0);
    const last = pickAssistantExamples(() => 0.99);
    expect(first).toHaveLength(3);
    expect(new Set(first).size).toBe(3);
    expect(last).toHaveLength(3);
    expect(last).not.toEqual(first);
  });

  it("todos os exemplos dos pools são compreendidos pelo parser sem precisar de pergunta extra", () => {
    const today = new Date("2026-11-30T12:00:00Z");
    const all = [
      ...ASSISTANT_EXAMPLE_POOLS.milesIntl,
      ...ASSISTANT_EXAMPLE_POOLS.cheapestIntl,
      ...ASSISTANT_EXAMPLE_POOLS.domesticBudget,
    ];
    for (const prompt of all) {
      const parsed = parse(prompt, { today, home: "GRU" });
      expect(parsed.destination, `destino ausente em: ${prompt}`).not.toBeNull();
      expect(parsed.missing, `campos faltando em: ${prompt}`).toEqual([]);
    }
  });
});

describe("escolhas rápidas inline na resposta do assistente", () => {
  const today = new Date("2026-11-30T12:00:00Z");

  it("oferece botões de origem quando a pergunta precisa da cidade de partida", () => {
    const parsed = parse("Lisboa em dezembro", { today });
    const choices = assistantInlineChoices({ parsed, hasQuestionOptions: false, hasQuestion: true });
    expect(choices.originOptions.length).toBeGreaterThanOrEqual(4);
    expect(choices.originOptions.some((o) => o.code === "GRU")).toBe(true);
    expect(choices.tripTypeOptions).toEqual([]);
  });

  it("oferece alternância para ida e volta na resposta quando assumiu só ida", () => {
    const parsed = parse("Lisboa em dezembro", { today, home: "GRU" });
    const choices = assistantInlineChoices({ parsed, hasQuestionOptions: false, hasQuestion: false });
    expect(choices.originOptions).toEqual([]);
    expect(choices.tripTypeOptions.map((t) => t.label)).toContain("Ida e volta (7 dias)");

    const followUp = parse(choices.tripTypeOptions[0].prompt, { today, home: "GRU", previous: parsed });
    expect(followUp.destination?.code).toBe("LIS");
    expect(followUp.tripType).toBe("ida_e_volta");
  });
});
