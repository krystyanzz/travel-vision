import { describe, expect, it } from "vitest";
import { breakEvenMiles } from "./breakEven";

describe("ponto de equilíbrio: até quantas milhas o resgate vale mais que pagar", () => {
  it("teto = (preço − taxas) × 1.000 ÷ custo do milheiro", () => {
    expect(breakEvenMiles({ cashBrl: 1890, taxesBrl: 0, cpmBrl: 20 })).toEqual({ kind: "ceiling", miles: 94_500 });
    expect(breakEvenMiles({ cashBrl: 1890, taxesBrl: 200, cpmBrl: 20 })).toEqual({ kind: "ceiling", miles: 84_500 });
  });

  it("arredonda para baixo: no teto exato o resgate já empata", () => {
    expect(breakEvenMiles({ cashBrl: 1000, taxesBrl: 0, cpmBrl: 30 })).toEqual({ kind: "ceiling", miles: 33_333 });
  });

  it("milhas sem custo (ganhas) valem em qualquer quantidade enquanto as taxas ficam abaixo do preço", () => {
    expect(breakEvenMiles({ cashBrl: 1890, taxesBrl: 200, cpmBrl: 0 })).toEqual({ kind: "always" });
  });

  it("taxas do resgate iguais ou acima do preço em dinheiro: milhas nunca compensam", () => {
    expect(breakEvenMiles({ cashBrl: 500, taxesBrl: 600, cpmBrl: 20 })).toEqual({ kind: "never" });
    expect(breakEvenMiles({ cashBrl: 500, taxesBrl: 500, cpmBrl: 0 })).toEqual({ kind: "never" });
  });

  it("dado inválido não vira número", () => {
    expect(breakEvenMiles({ cashBrl: 0, taxesBrl: 0, cpmBrl: 20 })).toBeNull();
    expect(breakEvenMiles({ cashBrl: Number.NaN, taxesBrl: 0, cpmBrl: 20 })).toBeNull();
    expect(breakEvenMiles({ cashBrl: 1890, taxesBrl: -1, cpmBrl: 20 })).toBeNull();
    expect(breakEvenMiles({ cashBrl: 1890, taxesBrl: 0, cpmBrl: -5 })).toBeNull();
  });
});
