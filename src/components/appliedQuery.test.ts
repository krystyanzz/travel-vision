import { describe, expect, it } from "vitest";
import { createQueryGate, type AppliedQuery, type QueryGate } from "./appliedQuery";

// Promessa controlada pelo teste: a resposta chega quando o teste mandar, na ordem que ele quiser.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface Params {
  destination: string;
}
const qsOf = (p: Params) => `de=GRU&para=${p.destination}&ida=2026-12-12`;

// A "tela" mínima de um cliente de busca: só o que a resposta da consulta aplicada pode tocar.
function fakeSearchScreen(gate: QueryGate<Params>) {
  const screen = { shown: null as string | null, error: null as string | null, loading: false, calls: [] as string[] };
  async function search(destination: string, response: Promise<string>) {
    const query = gate.apply({ destination }, qsOf({ destination }));
    screen.calls.push(query.qs);
    screen.loading = true;
    const out = await gate.settle(query, response);
    if (out.status === "stale") return;
    screen.loading = false;
    if (out.status === "failed") {
      screen.error = String(out.error);
      screen.shown = null;
      return;
    }
    screen.error = null;
    screen.shown = out.value;
  }
  return { screen, search };
}

describe("consulta aplicada: esta resposta ainda vale?", () => {
  it("a consulta mais nova vence mesmo quando volta primeiro (LIS aplicada, depois MAD; MAD responde antes)", async () => {
    const gate = createQueryGate<Params>();
    const { screen, search } = fakeSearchScreen(gate);
    const lis = deferred<string>();
    const mad = deferred<string>();

    const lisDone = search("LIS", lis.promise);
    const madDone = search("MAD", mad.promise);

    mad.resolve("preços de MAD");
    await madDone;
    expect(screen.shown).toBe("preços de MAD");
    expect(screen.loading).toBe(false);

    lis.resolve("preços de LIS");
    await lisDone;
    expect(screen.shown).toBe("preços de MAD");
    expect(gate.current()?.params.destination).toBe("MAD");
  });

  it("a resposta antiga que chega primeiro também é descartada e não encerra o carregamento da atual", async () => {
    const gate = createQueryGate<Params>();
    const { screen, search } = fakeSearchScreen(gate);
    const lis = deferred<string>();
    const mad = deferred<string>();

    const lisDone = search("LIS", lis.promise);
    const madDone = search("MAD", mad.promise);

    lis.resolve("preços de LIS");
    await lisDone;
    expect(screen.shown).toBeNull();
    expect(screen.loading).toBe(true);

    mad.resolve("preços de MAD");
    await madDone;
    expect(screen.shown).toBe("preços de MAD");
    expect(screen.loading).toBe(false);
  });

  it("erro de uma consulta antiga não aparece na tela da atual", async () => {
    const gate = createQueryGate<Params>();
    const { screen, search } = fakeSearchScreen(gate);
    const lis = deferred<string>();
    const mad = deferred<string>();

    const lisDone = search("LIS", lis.promise);
    const madDone = search("MAD", mad.promise);
    mad.resolve("preços de MAD");
    await madDone;

    lis.reject(new Error("Falha na busca"));
    await lisDone;
    expect(screen.error).toBeNull();
    expect(screen.shown).toBe("preços de MAD");
  });

  it("erro da consulta atual chega como falha, com o motivo", async () => {
    const gate = createQueryGate<Params>();
    const query = gate.apply({ destination: "MAD" }, qsOf({ destination: "MAD" }));
    const failure = new Error("Falha na busca");
    await expect(gate.settle(query, Promise.reject(failure))).resolves.toEqual({ status: "failed", error: failure });
  });

  it("'Atualizar agora' usa a consulta exibida, não o formulário em edição, e perde a vez se outra for aplicada", async () => {
    const gate = createQueryGate<Params>();
    const shown: AppliedQuery<Params> = gate.apply({ destination: "MAD" }, qsOf({ destination: "MAD" }));
    // o cliente digita LIS no formulário mas ainda não envia: nada é aplicado
    const editingForm: Params = { destination: "LIS" };
    expect(editingForm.destination).toBe("LIS");
    expect(gate.isCurrent(shown)).toBe(true);
    expect(shown.qs).toContain("para=MAD");

    const refresh = deferred<string>();
    const refreshDone = gate.settle(shown, refresh.promise);
    refresh.resolve("MAD atualizado");
    await expect(refreshDone).resolves.toEqual({ status: "current", value: "MAD atualizado" });

    // nova atualização da MAD em voo; o cliente então aplica LIS antes de ela voltar
    const late = deferred<string>();
    const lateDone = gate.settle(shown, late.promise);
    gate.apply(editingForm, qsOf(editingForm));
    late.resolve("MAD atualizado de novo");
    await expect(lateDone).resolves.toEqual({ status: "stale" });
  });

  it("reaplicar os mesmos parâmetros cria outra consulta: a resposta da primeira vez fica velha", async () => {
    const gate = createQueryGate<Params>();
    const first = gate.apply({ destination: "MAD" }, qsOf({ destination: "MAD" }));
    const again = gate.apply({ destination: "MAD" }, qsOf({ destination: "MAD" }));
    expect(again.id).toBeGreaterThan(first.id);
    expect(again.qs).toBe(first.qs);
    await expect(gate.settle(first, Promise.resolve("antiga"))).resolves.toEqual({ status: "stale" });
    await expect(gate.settle(again, Promise.resolve("nova"))).resolves.toEqual({ status: "current", value: "nova" });
  });

  it("sem consulta aplicada nada vale", () => {
    const gate = createQueryGate<Params>();
    expect(gate.current()).toBeNull();
    expect(gate.isCurrent(null)).toBe(false);
    expect(gate.isCurrent(undefined)).toBe(false);
  });

  it("cada tela tem seu próprio portão: Busca e Férias não se atrapalham", () => {
    const search = createQueryGate<Params>();
    const ferias = createQueryGate<Params>();
    const a = search.apply({ destination: "MAD" }, "para=MAD");
    const b = ferias.apply({ destination: "LIS" }, "para=LIS");
    expect(search.isCurrent(a)).toBe(true);
    expect(ferias.isCurrent(b)).toBe(true);
    // mesmo número de ordem em portões diferentes não confunde: vale a consulta, não o número
    expect(search.isCurrent(b)).toBe(false);
  });
});
