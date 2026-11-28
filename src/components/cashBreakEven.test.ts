import { describe, expect, it } from "vitest";
import { cashBreakEvenNote, parseUserCpm, type BreakEvenTrip } from "./cashBreakEven";

// Intl usa espaço não separável depois de "R$"; os testes comparam com espaço comum.
const plain = (s: string | undefined) => s?.replace(/ /g, " ");

// Cartão em dinheiro mínimo: a conta não depende de data nem do relógio.
function cashTrip(p: { totalBrl: number | null; origin?: string; destination?: string; cabin?: string | null; back?: { cabin: string | null } | null }): BreakEvenTrip {
  return {
    kind: "cash",
    totalBrl: p.totalBrl,
    out: { origin: p.origin ?? "GRU", destination: p.destination ?? "LIS", cabin: p.cabin === undefined ? "economy" : p.cabin },
    back: p.back ?? null,
  };
}

describe("ponto de equilíbrio nos cartões em dinheiro", () => {
  it("só ida com o milheiro do cliente: teto em milhas, taxas estimadas e a hipótese explícita", () => {
    const note = cashBreakEvenNote(cashTrip({ totalBrl: 3200 }), 20);
    expect(note?.spotId).toBe("tap-brasil-lisboa-economy");
    expect(note?.kind).toBe("ceiling");
    // (3.200 − 900) × 1.000 ÷ 20 = 115.000
    expect(plain(note?.text)).toBe("Vale usar milhas se o resgate sair por até 115.000 milhas + R$ 900 de taxas estimadas.");
    expect(plain(note?.assumption)).toBe(
      "Faixa típica no TAP Miles&Go: 22.000 a 60.000 milhas por trecho — referência, não é assento disponível. Calculado com o seu milheiro de R$ 20,00.",
    );
  });

  it("ida e volta sem milheiro informado: usa o milheiro de referência do programa e soma os dois trechos", () => {
    const note = cashBreakEvenNote(cashTrip({ totalBrl: 4000, back: { cabin: "economy" } }), null);
    // (4.000 − 2 × 900) × 1.000 ÷ 42 = 52.380,9… → 52.380 (para baixo: no teto exato já empata)
    expect(plain(note?.text)).toBe("Vale usar milhas se a ida e volta sair por até 52.380 milhas + R$ 1.800 de taxas estimadas.");
    expect(plain(note?.assumption)).toBe(
      "Faixa típica no TAP Miles&Go: 44.000 a 120.000 milhas na ida e volta (dois trechos) — referência, não é assento disponível. Calculado com o milheiro de referência do programa, R$ 42,00; informe o seu nos filtros.",
    );
  });

  it("quando as taxas estimadas já passam o preço, diz que o dinheiro sai melhor sem citar milheiro", () => {
    const note = cashBreakEvenNote(cashTrip({ totalBrl: 800 }), 20);
    expect(note?.kind).toBe("never");
    expect(plain(note?.text)).toBe("Aqui pagar em dinheiro sai melhor: só as taxas estimadas de um resgate (R$ 900) já passam este preço.");
    expect(plain(note?.assumption)).toBe("Faixa típica no TAP Miles&Go: 22.000 a 60.000 milhas por trecho — referência, não é assento disponível.");
    expect(note?.assumption).not.toContain("milheiro");

    const roundTrip = cashBreakEvenNote(cashTrip({ totalBrl: 1500, back: { cabin: "economy" } }), null);
    expect(plain(roundTrip?.text)).toBe(
      "Aqui pagar em dinheiro sai melhor: só as taxas estimadas da ida e volta com milhas (R$ 1.800) já passam este preço.",
    );
  });

  it("entre várias referências do trecho, prefere programa com transferência de bancos brasileiros", () => {
    // GRU → LIS Executiva: LifeMiles (63 mil) e Aeroplan (75 mil) não recebem pontos de bancos brasileiros; TAP (70 mil) recebe
    const note = cashBreakEvenNote(cashTrip({ totalBrl: 12000, cabin: "business" }), 25);
    expect(note?.spotId).toBe("tap-brasil-lisboa-business");
    // (12.000 − 1.100) × 1.000 ÷ 25 = 436.000
    expect(plain(note?.text)).toBe("Vale usar milhas se o resgate sair por até 436.000 milhas + R$ 1.100 de taxas estimadas.");
  });

  it("sem programa com transferência brasileira no trecho, usa a referência que existe", () => {
    const note = cashBreakEvenNote(cashTrip({ totalBrl: 9000, destination: "MIA", cabin: "business" }), null);
    expect(note?.spotId).toBe("aadvantage-brasil-eua-business");
    // (9.000 − 300) × 1.000 ÷ 70 = 124.285,7… → 124.285
    expect(plain(note?.text)).toBe("Vale usar milhas se o resgate sair por até 124.285 milhas + R$ 300 de taxas estimadas.");
    expect(plain(note?.assumption)).toContain("Faixa típica no American AAdvantage: 57.500 a 150.000 milhas por trecho");
  });

  it("sem faixa de referência para o trecho, a cabine ou o sentido: nenhuma frase (nada inventado)", () => {
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 3200, destination: "JFK" }), 20)).toBeNull();
    // Curitiba não está entre as saídas da tabela TAP: exigiria voo de posicionamento, outro trecho
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 3200, origin: "CWB" }), 20)).toBeNull();
    // as faixas são saindo do Brasil
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 3200, origin: "LIS", destination: "GRU" }), 20)).toBeNull();
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 3200, cabin: "premium_economy" }), 20)).toBeNull();
  });

  it("só compara a mesma cabine: cabine desconhecida ou ida e volta com cabines diferentes ficam de fora", () => {
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 3200, cabin: null }), 20)).toBeNull();
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 9000, cabin: "business", back: { cabin: "economy" } }), 20)).toBeNull();
    expect(cashBreakEvenNote(cashTrip({ totalBrl: 9000, cabin: "economy", back: { cabin: null } }), 20)).toBeNull();
  });

  it("só para cartões em dinheiro com preço", () => {
    expect(cashBreakEvenNote({ ...cashTrip({ totalBrl: 3200 }), kind: "award" }, 20)).toBeNull();
    expect(cashBreakEvenNote(cashTrip({ totalBrl: null }), 20)).toBeNull();
  });
});

describe("milheiro digitado pelo cliente", () => {
  it("aceita o jeito brasileiro de digitar", () => {
    expect(parseUserCpm("20")).toBe(20);
    expect(parseUserCpm(" 18,50 ")).toBe(18.5);
  });

  it("vazio, zero, negativo ou texto: não informado (vale a referência do programa)", () => {
    expect(parseUserCpm("")).toBeNull();
    expect(parseUserCpm("0")).toBeNull();
    expect(parseUserCpm("-5")).toBeNull();
    expect(parseUserCpm("vinte")).toBeNull();
  });
});
