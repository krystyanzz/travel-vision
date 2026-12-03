import { describe, expect, it } from "vitest";
import type { FlexResult, FlexWindow } from "@/core/flex/engine";
import { clampDayRange, emptyWindowHint, isInitialFlexLoading, mergeFlexResults, parseBoundedDays } from "./feriasStatus";

describe("Férias: explicação quando ainda não há janela com preço", () => {
  it("depois de uma falha, não diz que as fontes estão sendo consultadas e oferece nova tentativa", () => {
    const text = emptyWindowHint("error", true);
    expect(text).not.toMatch(/consultando|sendo consultadas/i);
    expect(text).toMatch(/Tente de novo/);
  });

  it("só fala em consulta em andamento enquanto ela de fato acontece", () => {
    expect(emptyWindowHint("running", true)).toMatch(/consultando/i);
    expect(emptyWindowHint("idle", true)).not.toMatch(/consultando|sendo consultadas/i);
    expect(emptyWindowHint("done", true)).not.toMatch(/consultando|sendo consultadas/i);
  });

  it("sem fonte disponível, não promete consulta", () => {
    expect(emptyWindowHint("idle", false)).toMatch(/Nenhuma fonte/);
  });

  it("suprime o estado vazio/erro enquanto a coleta inicial ainda está rodando", () => {
    expect(isInitialFlexLoading(false, "running")).toBe(true);
    expect(isInitialFlexLoading(true, "running")).toBe(false);
    expect(isInitialFlexLoading(false, "done")).toBe(false);
    expect(isInitialFlexLoading(false, "error")).toBe(false);
    expect(isInitialFlexLoading(false, "idle")).toBe(false);
  });
});

describe("Férias: seletor de duração (stepper)", () => {
  it("mantém mínimo <= máximo e respeita limites 1..45", () => {
    expect(clampDayRange({ minDays: 14, maxDays: 21 }, "min", 25)).toEqual({ minDays: 25, maxDays: 25 });
    expect(clampDayRange({ minDays: 14, maxDays: 21 }, "max", 10)).toEqual({ minDays: 10, maxDays: 10 });
    expect(clampDayRange({ minDays: 14, maxDays: 21 }, "min", 0)).toEqual({ minDays: 1, maxDays: 21 });
    expect(clampDayRange({ minDays: 14, maxDays: 21 }, "max", 99)).toEqual({ minDays: 14, maxDays: 45 });
    expect(parseBoundedDays("abc", "99")).toEqual({ minDays: 14, maxDays: 45 });
    expect(parseBoundedDays("20", "10")).toEqual({ minDays: 20, maxDays: 20 });
  });
});

describe("Férias: mesclagem serverless de resultados por mês", () => {
  const win = (departDate: string, returnDate: string, totalBrl: number): FlexWindow => ({
    departDate,
    returnDate,
    days: 14,
    totalBrl,
    ticket: "ida_e_volta",
    carrier: "LA",
    stops: 0,
    sources: ["serpapi-explore"],
    observedAt: "2027-01-01T00:00:00Z",
    keys: [departDate],
  });

  const makeResult = (janPrice: number | null, febPrice: number | null): FlexResult => {
    const janBest = janPrice != null ? win("2027-01-10", "2027-01-24", janPrice) : null;
    const febBest = febPrice != null ? win("2027-02-10", "2027-02-24", febPrice) : null;
    return {
      query: { origin: "GRU", destination: "LON", fromMonth: "2027-01", toMonth: "2027-02", minDays: 14, maxDays: 21 },
      windows: [janBest, febBest].filter((x): x is FlexWindow => Boolean(x)).sort((a, b) => a.totalBrl - b.totalBrl),
      days: [
        { date: "2027-01-10", status: janBest ? "ok" : "sem_dado", best: janBest },
        { date: "2027-02-10", status: febBest ? "ok" : "sem_dado", best: febBest },
      ],
      months: [
        { month: "2027-01", status: janBest ? "ok" : "sem_dado", best: janBest, coverage: janBest ? 1 : 0 },
        { month: "2027-02", status: febBest ? "ok" : "sem_dado", best: febBest, coverage: febBest ? 1 : 0 },
      ],
      coverage: ([janBest, febBest].filter(Boolean).length) / 2,
      generatedAt: "2027-01-01T00:00:00Z",
    };
  };

  it("preserva janeiro já carregado ao consultar fevereiro em instância serverless limpa", () => {
    const prev = makeResult(4200, null);
    const next = makeResult(null, 3800);
    const merged = mergeFlexResults(prev, next);
    expect(merged.windows.map((w) => [w.departDate, w.totalBrl])).toEqual([
      ["2027-02-10", 3800],
      ["2027-01-10", 4200],
    ]);
    expect(merged.months.map((m) => [m.month, m.status])).toEqual([
      ["2027-01", "ok"],
      ["2027-02", "ok"],
    ]);
    expect(merged.coverage).toBe(1);
  });

  it("substitui preço superado quando a nova observação do mesmo dia é mais recente", () => {
    const prev = makeResult(100, null);
    const next = makeResult(200, null);
    next.days[0].best!.observedAt = "2027-01-02T00:00:00Z";
    const merged = mergeFlexResults(prev, next);
    expect(merged.windows[0].totalBrl).toBe(200);
  });
});
