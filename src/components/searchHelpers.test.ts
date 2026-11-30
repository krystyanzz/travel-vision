import { describe, expect, it } from "vitest";
import { isConfirmingTariff, shouldAutoConfirmTariff, shouldShowSortTabs } from "./searchHelpers";

describe("abas de ordenação da busca", () => {
  it("ficam escondidas quando todas apontam para o mesmo voo", () => {
    const only = { id: "tp82" };
    expect(shouldShowSortTabs([only, only, only])).toBe(false);
  });

  it("ficam escondidas sem resultado", () => {
    expect(shouldShowSortTabs([undefined, undefined, undefined])).toBe(false);
  });

  it("aparecem quando pelo menos duas abas levam a voos diferentes", () => {
    expect(shouldShowSortTabs([{ id: "tp82" }, { id: "tp82" }, { id: "la8146" }])).toBe(true);
  });
});

describe("confirmação automática da tarifa na busca", () => {
  it("dispara confirmação automática quando onDemand está ativo e a busca ainda não foi tentada", () => {
    expect(shouldAutoConfirmTariff({ onDemand: true, alreadyTried: false })).toBe(true);
    expect(shouldAutoConfirmTariff({ onDemand: true, alreadyTried: true })).toBe(false);
    expect(shouldAutoConfirmTariff({ onDemand: false, alreadyTried: false })).toBe(false);
  });

  it("sinaliza estado 'Confirmando a tarifa' apenas enquanto está rodando sem resultados ainda", () => {
    expect(isConfirmingTariff({ tripsCount: 0, refreshingRunning: true })).toBe(true);
    expect(isConfirmingTariff({ tripsCount: 0, refreshingRunning: false })).toBe(false);
    expect(isConfirmingTariff({ tripsCount: 2, refreshingRunning: true })).toBe(false);
  });
});
