import { describe, expect, it } from "vitest";
import { shouldShowSortTabs } from "./searchHelpers";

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
