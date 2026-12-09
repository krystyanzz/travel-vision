import { describe, expect, it, vi } from "vitest";
import { MemoryCommunityReportsStore, CommunityReportsUnavailable, computeReporterHash } from "../../../src/core/awards/community";
import { createCommunityCommands, parseViCommand, parseViDate } from "./vi";

const now = new Date("2026-11-26T12:00:00Z");
const secret = "community-test-secret-0123456789";

describe("parseViCommand", () => {
  it("interpreta a sintaxe ISO com taxas", () => {
    expect(parseViCommand("GRU LIS 2027-03-20 smiles 55000 290", now)).toEqual({
      ok: true,
      input: { origin: "GRU", destination: "LIS", departDate: "2027-03-20", cabin: "economy", program: "smiles", miles: 55000, taxesBrl: 290 },
    });
  });

  it("interpreta conectores, data BR, sufixo k e cabine", () => {
    expect(parseViCommand("GRU para LIS 20/03/2027 Smiles 55k 290 executiva", now)).toMatchObject({
      ok: true,
      input: { origin: "GRU", destination: "LIS", departDate: "2027-03-20", cabin: "business", program: "smiles", miles: 55000, taxesBrl: 290 },
    });
  });

  it("aceita programa com underscore/composto e omite taxas", () => {
    const parsed = parseViCommand("GRU MIA 15/06/2027 latam_pass 42k", now);
    expect(parsed).toEqual({
      ok: true,
      input: { origin: "GRU", destination: "MIA", departDate: "2027-06-15", cabin: "economy", program: "latam_pass", miles: 42000 },
    });
    expect(parseViCommand("gru mia 15/06/2027 latam pass 42 mil r$ 310,50", now)).toMatchObject({
      ok: true, input: { origin: "GRU", destination: "MIA", program: "latam_pass", miles: 42000, taxesBrl: 310.5 },
    });
  });

  it("diferencia TAP programa de IATA pela posição", () => {
    expect(parseViCommand("GRU LIS 20/03/2027 tap 70k", now)).toMatchObject({ ok: true, input: { program: "tap" } });
  });

  it("lista campos ausentes", () => {
    expect(parseViCommand("GRU LIS smiles", now)).toEqual({ ok: false, reason: "invalid", missing: ["departDate", "miles"], unknownToken: false });
  });

  it("rejeita texto livre e dados sensíveis", () => {
    expect(parseViCommand("GRU LIS 20/03/2027 smiles 55k vi no app ontem", now)).toMatchObject({ ok: false, unknownToken: true });
    expect(parseViCommand("GRU LIS 20/03/2027 smiles 55k fulano@mail.com", now)).toEqual({ ok: false, reason: "sensitive" });
    expect(parseViCommand("GRU LIS 20/03/2027 smiles 55k 123.456.789-09", now)).toEqual({ ok: false, reason: "sensitive" });
    expect(parseViCommand("GRU LIS 20/03/2027 smiles 55k https://x.y", now)).toEqual({ ok: false, reason: "sensitive" });
  });

  it("resolve DD/MM para a próxima ocorrência e rejeita datas inválidas", () => {
    expect(parseViDate("20/03", now)).toBe("2027-03-20");
    expect(parseViDate("30/12", now)).toBe("2026-12-30");
    expect(parseViDate("31/02/2027", now)).toBeNull();
  });
});

describe("comandos comunitários", () => {
  const setup = (storeFactory?: () => MemoryCommunityReportsStore) => {
    const store = new MemoryCommunityReportsStore();
    const send = vi.fn(async (_chat: number, _text: string, _markup?: unknown) => ({}));
    const commands = createCommunityCommands({
      send, now: () => now, appBase: "https://travel-vision.vercel.app/explorar",
      community: { store: storeFactory ?? (() => store), secret: () => secret },
    });
    const lastText = () => send.mock.lastCall?.[1] ?? "";
    return { store, send, commands, lastText };
  };

  it("registra relato com HMAC do chat (sem chatId em claro) e apaga pelo recibo", async () => {
    const { store, commands, lastText } = setup();
    await commands.report(111, "GRU LIS 20/03/2027 smiles 55k 290 executiva");
    const text = lastText();
    expect(text).toContain("Relato registrado");
    expect(text).toContain("GRU → LIS · 20/03/2027 · Executiva");
    expect(text).toContain("55.000 milhas");
    const match = /\/apagar_relato (\S+) (\S+)/.exec(text);
    expect(match).not.toBeNull();
    const [, id, receipt] = match!;

    const stored = await store.listActive({ origin: "GRU", destination: "LIS" }, now);
    expect(stored).toHaveLength(1);
    expect(stored[0].reporterHash).toBe(computeReporterHash("telegram:111", secret, now));
    expect(JSON.stringify(stored)).not.toContain("111");

    await commands.erase(111, `${id} wrong${receipt}`);
    expect(lastText()).toContain("Não encontrei");
    expect(store.size).toBe(1);
    await commands.erase(111, `${id} ${receipt}`);
    expect(lastText()).toContain("Relato apagado");
    expect(store.size).toBe(0);
    await commands.erase(111, `${id} ${receipt}`);
    expect(lastText()).toContain("Não encontrei");
  });

  it("deduplica relato do mesmo chat no mesmo voo", async () => {
    const { store, commands, lastText } = setup();
    await commands.report(111, "GRU LIS 20/03/2027 smiles 55k");
    await commands.report(111, "GRU LIS 20/03/2027 smiles 60k");
    expect(lastText()).toContain("Relato atualizado");
    expect(store.size).toBe(1);
  });

  it("responde com guia de 3 linhas quando faltam campos", async () => {
    const { send, commands, lastText } = setup();
    await commands.report(111, "GRU LIS");
    expect(lastText()).toContain("Faltou: data, programa, milhas.");
    expect(lastText()).toContain("/vi GRU LIS 20/03/2027 smiles 55k 290 executiva");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("explica rejeição de plausibilidade e indisponibilidade sem lançar", async () => {
    const { commands, lastText } = setup();
    await commands.report(111, "GRU LIS 20/03/2027 smiles 1k");
    expect(lastText()).toContain("Relato não registrado");
    await commands.report(111, "GRU LIS 20/03/2026 smiles 50k");
    expect(lastText()).toContain("passado");

    const broken = setup(() => { throw new CommunityReportsUnavailable("sem banco"); });
    await broken.commands.report(111, "GRU LIS 20/03/2027 smiles 55k");
    expect(broken.lastText()).toContain("indisponíveis");
    await broken.commands.erase(111, "01234567-1234-4321-8123-123456789abc " + "a".repeat(43));
    expect(broken.lastText()).toContain("indisponíveis");
  });

  it("valida argumentos de /apagar_relato", async () => {
    const { commands, lastText } = setup();
    await commands.erase(111, "");
    expect(lastText()).toContain("Use: /apagar_relato");
    await commands.erase(111, "nao-e-uuid " + "a".repeat(43));
    expect(lastText()).toContain("Use: /apagar_relato");
  });

  it("/promos mostra honestamente ausência de campanha e faixas históricas com botão", async () => {
    const { send, commands, lastText } = setup();
    await commands.promos(111, "");
    expect(lastText()).toContain("Não há campanha bonificada ativa verificada no momento");
    expect(lastText()).toContain("Livelo → Smiles: 70–100%");
    expect(lastText()).toMatch(/Esfera → .*: 30–50%/);
    expect(lastText()).toMatch(/C6 .*→ TAP.*: 30–60%/);
    expect(send.mock.lastCall?.[2]).toEqual({
      inline_keyboard: [[{ text: "Ver promoções no site", style: "success", url: "https://travel-vision.vercel.app/promocoes" }]],
    });

    await commands.promos(111, "esfera");
    expect(lastText()).not.toContain("Livelo");
    expect(lastText()).toContain("para esse banco");

    await commands.promos(111, "nubank");
    expect(lastText()).toContain("Banco não reconhecido");
  });

  it("usa fuso de São Paulo em DD/MM, aceita R$ 1290,50 e TAP Miles&Go, limita spam e apaga em cascata", async () => {
    // 22h em São Paulo do dia 09/12/2026 = 01h UTC de 10/12/2026
    const spNight = new Date("2026-12-10T01:00:00Z");
    const parsed = parseViCommand("GRU LIS 09/12 TAP Miles&Go 55k R$ 1290,50", spNight);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.departDate).toBe("2026-12-09");
      expect(parsed.input.program).toBe("tap");
      expect(parsed.input.taxesBrl).toBe(1290.5);
    }

    const { store, commands, lastText } = setup();
    for (let i = 0; i < 5; i++) {
      await commands.report(111, `GRU LIS 2${i}/03/2027 smiles 55k 290`);
    }
    expect(store.size).toBe(5);
    await commands.report(111, "GRU MIA 28/03/2027 smiles 60k 300");
    expect(lastText()).toContain("Limite de relatos atingido");
    expect(store.size).toBe(5);

    await commands.eraseAllForChat(111);
    expect(store.size).toBe(0);
  });
});
