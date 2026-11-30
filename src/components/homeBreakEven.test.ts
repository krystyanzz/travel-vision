import { describe, expect, it } from "vitest";
import { buildHomeBreakEvenView, HOME_BREAK_EVEN_EXAMPLE } from "./homeBreakEven";

describe("exemplo interativo de ponto de equilíbrio na página inicial", () => {
  it("calcula cerca de 21,5 mil milhas para São Paulo → Buenos Aires a R$ 627 com milheiro R$ 17,50", () => {
    expect(HOME_BREAK_EVEN_EXAMPLE).toMatchObject({
      origin: "GRU",
      destination: "EZE",
      cashBrl: 627,
      estimatedTaxesBrl: 250,
      defaultCpmBrl: 17.5,
      isIllustrative: true,
    });

    const view = buildHomeBreakEvenView(17.5);
    expect(view.ceilingMiles).toBe(21_542);
    expect(view.shortMilesLabel).toBe("21,5 mil milhas");
    expect(view.isIllustrative).toBe(true);
  });

  it("recalcula o teto conforme o custo do milheiro muda", () => {
    const lower = buildHomeBreakEvenView(25);
    const higher = buildHomeBreakEvenView(15);
    expect(lower.ceilingMiles).toBe(15_080);
    expect(higher.ceilingMiles).toBe(25_133);
    expect(higher.ceilingMiles!).toBeGreaterThan(lower.ceilingMiles!);
  });

  it("limita valores fora da faixa segura de exibição", () => {
    const clampedLow = buildHomeBreakEvenView(1);
    const clampedHigh = buildHomeBreakEvenView(999);
    expect(clampedLow.cpmBrl).toBeGreaterThanOrEqual(10);
    expect(clampedHigh.cpmBrl).toBeLessThanOrEqual(45);
  });
});
