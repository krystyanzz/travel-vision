import { describe, expect, it } from "vitest";
import { emptyWindowHint, isInitialFlexLoading } from "./feriasStatus";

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
