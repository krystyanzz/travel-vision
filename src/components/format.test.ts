import { describe, expect, it } from "vitest";
import { toDecimalInput } from "./format";

describe("valor calculado que vira campo editável", () => {
  it("usa vírgula decimal, como o cliente brasileiro digita", () => {
    expect(toDecimalInput(19.44)).toBe("19,44");
  });

  it("não usa separador de milhar, para não ser relido como decimal", () => {
    expect(toDecimalInput(1050.5)).toBe("1050,5");
  });

  it("número inteiro fica sem casas decimais", () => {
    expect(toDecimalInput(20)).toBe("20");
  });
});
