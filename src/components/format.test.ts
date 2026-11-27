import { describe, expect, it } from "vitest";
import { localCivilDate, parseDecimalInput, toDecimalInput } from "./format";

describe("data de hoje para o viajante", () => {
  it("usa o dia do calendário local, não o dia em UTC (21h30 no Brasil ainda é hoje)", () => {
    expect(localCivilDate(new Date(2026, 10, 27, 21, 30))).toBe("2026-11-27");
    expect(localCivilDate(new Date(2027, 0, 5, 0, 10))).toBe("2027-01-05");
  });
});

describe("número digitado pelo cliente", () => {
  it("entende vírgula decimal e ponto de milhar do jeito brasileiro", () => {
    expect(parseDecimalInput("19,44")).toBe(19.44);
    expect(parseDecimalInput("70.000")).toBe(70_000);
    expect(parseDecimalInput("1.050,50")).toBe(1050.5);
    expect(parseDecimalInput("19.44")).toBe(19.44);
    expect(parseDecimalInput("0")).toBe(0);
  });

  it("campo vazio, texto ou negativo não vira zero silencioso", () => {
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput("   ")).toBeNull();
    expect(parseDecimalInput("abc")).toBeNull();
    expect(parseDecimalInput("-3")).toBeNull();
  });
});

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
