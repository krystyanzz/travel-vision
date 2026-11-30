import { describe, expect, it } from "vitest";
import { calendarDayLabel, calendarKeyTarget, calendarMonthName } from "./calendarLabels";

// "Hoje" é sempre injetado: o rótulo nunca lê o relógio real.
const today = "2026-11-27";

describe("nome acessível do dia no calendário de preços", () => {
  it("dia com preço: dia da semana, data por extenso, valor como na célula, nível e seleção", () => {
    expect(calendarDayLabel({ date: "2027-02-24", lowestAmount: 1992, level: "baixo", selected: true, today })).toBe(
      "quarta-feira, 24 de fevereiro, R$ 1.992, preço baixo, selecionado",
    );
  });

  it("cada nível vira texto, para a cor não ser a única pista", () => {
    const label = (level: "baixo" | "normal" | "alto" | "insuficiente") => calendarDayLabel({ date: "2027-02-24", lowestAmount: 1992, level, selected: false, today });
    expect(label("baixo")).toBe("quarta-feira, 24 de fevereiro, R$ 1.992, preço baixo");
    expect(label("normal")).toBe("quarta-feira, 24 de fevereiro, R$ 1.992, preço normal");
    expect(label("alto")).toBe("quarta-feira, 24 de fevereiro, R$ 1.992, preço alto");
    expect(label("insuficiente")).toBe("quarta-feira, 24 de fevereiro, R$ 1.992, poucos dados para comparar");
  });

  it("dia sem preço diz que não houve preço observado, sem inventar valor", () => {
    expect(calendarDayLabel({ date: "2027-02-25", lowestAmount: null, selected: false, today })).toBe("quinta-feira, 25 de fevereiro, sem preço observado");
  });

  it("valor arredondado igual ao que a célula mostra", () => {
    expect(calendarDayLabel({ date: "2027-03-01", lowestAmount: 2023.6, level: "alto", selected: false, today })).toBe(
      "segunda-feira, 1 de março, R$ 2.024, preço alto",
    );
  });

  it("preço sem nível classificado não ganha nível inventado", () => {
    expect(calendarDayLabel({ date: "2027-02-24", lowestAmount: 1992, selected: false, today })).toBe("quarta-feira, 24 de fevereiro, R$ 1.992");
  });

  it("marca o dia de hoje", () => {
    expect(calendarDayLabel({ date: "2026-11-27", lowestAmount: 850, level: "normal", selected: true, today })).toBe(
      "sexta-feira, 27 de novembro, hoje, R$ 850, preço normal, selecionado",
    );
  });

  it("dia que já passou não anuncia preço (a célula mostra só um traço)", () => {
    expect(calendarDayLabel({ date: "2026-11-26", lowestAmount: 990, level: "baixo", selected: false, today })).toBe("quinta-feira, 26 de novembro, dia já passou");
  });

  it("dia sem preço também pode estar selecionado (data escolhida na busca)", () => {
    expect(calendarDayLabel({ date: "2026-12-01", lowestAmount: null, selected: true, today })).toBe("terça-feira, 1 de dezembro, sem preço observado, selecionado");
  });
});

describe("nome do mês do calendário", () => {
  it("mês e ano por extenso, em minúsculas para compor frases", () => {
    expect(calendarMonthName("2027-02")).toBe("fevereiro de 2027");
    expect(calendarMonthName("2026-12")).toBe("dezembro de 2026");
  });
});

describe("navegação por setas entre os dias", () => {
  const all = Array.from({ length: 31 }, () => true);

  it("← e → andam um dia; ↑ e ↓ andam uma semana", () => {
    expect(calendarKeyTarget("ArrowRight", 3, all)).toBe(4);
    expect(calendarKeyTarget("ArrowLeft", 3, all)).toBe(2);
    expect(calendarKeyTarget("ArrowDown", 3, all)).toBe(10);
    expect(calendarKeyTarget("ArrowUp", 10, all)).toBe(3);
  });

  it("pula dias indisponíveis (passados ou sem preço)", () => {
    const gaps = [true, false, false, true, true];
    expect(calendarKeyTarget("ArrowRight", 0, gaps)).toBe(3);
    expect(calendarKeyTarget("ArrowLeft", 3, gaps)).toBe(0);
    // ↓ continua na mesma coluna: a posição 8 está indisponível, então vai para a 15
    const column = Array.from({ length: 16 }, (_, i) => i !== 2 && i !== 8);
    expect(calendarKeyTarget("ArrowDown", 1, column)).toBe(15);
    expect(calendarKeyTarget("ArrowUp", 15, column)).toBe(1);
  });

  it("na borda o foco fica onde está (a tecla é consumida para a página não rolar)", () => {
    expect(calendarKeyTarget("ArrowUp", 2, all)).toBe(2);
    expect(calendarKeyTarget("ArrowRight", 30, all)).toBe(30);
    expect(calendarKeyTarget("ArrowLeft", 3, [false, false, false, true])).toBe(3);
  });

  it("Home e End vão ao primeiro e ao último dia disponível", () => {
    const available = [false, false, true, true, true, false];
    expect(calendarKeyTarget("Home", 4, available)).toBe(2);
    expect(calendarKeyTarget("End", 2, available)).toBe(4);
  });

  it("outras teclas seguem o comportamento nativo do botão", () => {
    for (const key of ["Enter", " ", "Tab", "a", "PageDown"]) expect(calendarKeyTarget(key, 3, all)).toBeNull();
  });
});
