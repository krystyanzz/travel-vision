import { describe, expect, it } from "vitest";
import { MAX_MILHEIRO_BRL, MIN_MILHEIRO_BRL, normalizeMilheiro } from "./userMilheiro";

describe("userMilheiro", () => {
  it("normaliza e arredonda valores dentro da faixa válida", () => {
    expect(normalizeMilheiro(17.5)).toBe(17.5);
    expect(normalizeMilheiro(24.336)).toBe(24.34);
    expect(normalizeMilheiro(MIN_MILHEIRO_BRL)).toBe(MIN_MILHEIRO_BRL);
    expect(normalizeMilheiro(MAX_MILHEIRO_BRL)).toBe(MAX_MILHEIRO_BRL);
  });

  it("rejeita valores fora dos limites ou inválidos", () => {
    expect(normalizeMilheiro(null)).toBeNull();
    expect(normalizeMilheiro(undefined)).toBeNull();
    expect(normalizeMilheiro(Number.NaN)).toBeNull();
    expect(normalizeMilheiro(4.99)).toBeNull();
    expect(normalizeMilheiro(251)).toBeNull();
  });
});
