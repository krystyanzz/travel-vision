import { describe, expect, it, vi } from "vitest";
import { TelegramClient } from "./client";
import { parseAlert, parseOffline } from "./parser";
import { formatOffers } from "./messages";
import { runPolling } from "./polling";
import { streamAlert } from "./stream";

const clock = new Date("2026-11-26T12:00:00Z");
const response = (data: unknown, status = 200) => Response.json(data, { status });

describe("Telegram", () => {
  it("respeita retry_after antes de reenviar", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ ok: false, error_code: 429, parameters: { retry_after: 3 } }, 429))
      .mockResolvedValueOnce(response({ ok: true, result: {} }));
    const wait = vi.fn(async (_ms: number, _signal: AbortSignal) => {});
    await new TelegramClient("test", fetcher, wait).sendMessage({ chat_id: 12, text: "Olá" });
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait.mock.calls[0][0]).toBeGreaterThanOrEqual(2950);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("encerra polling no primeiro conflito", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ ok: false, error_code: 409 }, 409));
    await expect(runPolling(new TelegramClient("test", fetcher), vi.fn(), new AbortController().signal))
      .rejects.toMatchObject({ status: 409 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("compõe tabela compacta com estilos de ação", () => {
    const card = formatOffers("Melhores ofertas", [{
      label: "GRU → LIS", miles: 50000, taxesBrl: 235, cashBrl: 3800, cpmBrl: 71.3, score: 85, verdict: "MILES",
      availability: "confirmed",
    }], [{ text: "Ver oferta", url: "https://example.com", style: "success" },
      { text: "Pausar", callback_data: "pause", style: "danger" }]);
    expect(card.rich.blocks[1]).toMatchObject({ type: "table", is_compact: true });
    expect(card.fallback).toContain("VALE MILHAS");
    expect(card.fallback).toContain("Preço confirmado");
    expect(card.keyboard?.inline_keyboard[0].map(button => button.style)).toEqual(["success", "danger"]);
  });

  it("monta card vertical limpo para oferta em dinheiro com selo de disponibilidade e registra setMyCommands (P4)", async () => {
    const card = formatOffers("Oferta encontrada", [{
      label: "GRU → LIS · 20/03/2027", cashBrl: 2450, cpmBrl: null, score: 78, verdict: "CASH",
      availability: "unconfirmed",
    }]);
    expect(card.fallback).toContain("Tarifa em cache · confirmar no site");
    expect(card.fallback).not.toContain("Milhas + taxas: —");
    expect(card.fallback).not.toContain("CPM (R$/milheiro): —");

    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ ok: true, result: true }));
    const { BOT_COMMANDS } = await import("./client");
    await new TelegramClient("test", fetcher).setMyCommands(BOT_COMMANDS);
    expect(String(fetcher.mock.calls[0][0])).toMatch(/\/setMyCommands$/);
    const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(body.commands.map((c: { command: string }) => c.command)).toEqual(["start", "explorar", "alertas", "vi", "promos", "ajuda", "esquecer"]);
  });

  it("atualiza o mesmo rascunho enquanto a interpretação está em andamento", async () => {
    let finish = () => {};
    const parsed = new Promise<string>(resolve => { finish = () => resolve("Pronto"); });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ ok: true, result: {} }))
      .mockImplementationOnce(async () => {
        finish();
        return response({ ok: true, result: {} });
      });
    const client = new TelegramClient("test", fetcher);
    const sendDraft = vi.spyOn(client, "sendMessageDraft");
    await expect(streamAlert(client, 12, () => parsed, 20)).resolves.toBe("Pronto");
    expect(sendDraft).toHaveBeenCalledTimes(2);
    const [first, progress] = sendDraft.mock.calls;
    expect(first[0].draft_id).toBe(progress[0].draft_id);
    expect(first[0].text).not.toBe(progress[0].text);
  });
});

describe("Parser de alertas", () => {
  const query = "Me avise de GRU para Europa em março de 2027, executiva, Smiles ou Avios, até 60 mil milhas, R$ 3.000, score 80";
  const ambiguousQuery = "quero escapar pra um lugar quente saindo daqui em março de 2027";
  it("expande região, programas e limites sem rede", () => {
    expect(parseOffline(query, clock)).toMatchObject({
      originIatas: ["GRU"], destinationIatas: expect.arrayContaining(["LIS", "MAD"]),
      departFrom: "2027-03-01", departTo: "2027-03-31", cabins: ["business"], programs: ["smiles", "avios"],
      maxMiles: 60000, maxCashBrl: 3000, minDealScore: 80,
    });
  });

  it("usa parseOffline antes da LLM e evita chamada externa para pedidos claros (E8)", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const env = { PROVIDER_MODE: "live", LLM_PROVIDER: "gemini", LLM_API_KEY: "test" };
    const draft = await parseAlert("GRU para LIS em março de 2027 até R$ 3.000", clock, env, fetcher);
    expect(draft).toMatchObject({
      originIatas: ["GRU"],
      destinationIatas: ["LIS"],
      departFrom: "2027-03-01",
      departTo: "2027-03-31",
      maxCashBrl: 3000,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("valida structured output no fallback LLM e ignora a LLM no modo mock", async () => {
    const { originIatas, destinationIatas, departFrom, departTo, cabins, mode, programs, maxCashBrl, maxMiles, directOnly } =
      parseOffline(query, clock)!;
    const draft = { originIatas, destinationIatas, departFrom, departTo, cabins, mode, programs, maxCashBrl, maxMiles, directOnly };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({
      choices: [{ message: { content: JSON.stringify({ ...draft, minDealScore: 91 }) } }],
    }));
    const env = { PROVIDER_MODE: "live", LLM_PROVIDER: "openai", LLM_API_KEY: "test" };
    expect((await parseAlert(ambiguousQuery, clock, env, fetcher))?.minDealScore).toBe(91);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      response_format: { json_schema: { strict: true, schema: { additionalProperties: false } } },
    });
    expect(await parseAlert(ambiguousQuery, clock, { ...env, PROVIDER_MODE: "mock" }, fetcher)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["gemini", "anthropic"] as const)("interpreta a resposta estruturada de %s quando parseOffline não resolve", async provider => {
    const json = JSON.stringify({ originIatas: ["VIX"], destinationIatas: ["MIA"], departFrom: "2027-03-01",
      departTo: "2027-03-31", cabins: ["economy"], mode: "cash", programs: [], maxCashBrl: 2700, maxMiles: null,
      minDealScore: 82, directOnly: true });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(provider === "gemini"
      ? { candidates: [{ content: { parts: [{ text: json }] } }] }
      : { content: [{ type: "text", text: json }] }));
    const env = { PROVIDER_MODE: "live", LLM_PROVIDER: provider, LLM_API_KEY: "test" };
    expect(await parseAlert(ambiguousQuery, clock, env, fetcher)).toMatchObject({ originIatas: ["VIX"], destinationIatas: ["MIA"],
      maxCashBrl: 2700, minDealScore: 82, directOnly: true });
    const request = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    if (provider === "anthropic") expect(request.model).toBe("claude-haiku-4-5");
    const schema = provider === "gemini" ? request.generationConfig.responseJsonSchema : request.output_config.format.schema;
    expect(schema).toMatchObject({ type: "object", additionalProperties: false, required: expect.arrayContaining(["departFrom"]) });
    expect(JSON.stringify(schema)).not.toMatch(/"maximum"|"minimum"|"maxItems"/);
  });

  it("entende milhares separados por espaço e exclusão 'sem milhas'", () => {
    const now = new Date("2026-12-03T12:00:00Z");
    const cash = parseOffline("GRU pra LIS até R$ 2 500 sem milhas", now);
    expect(cash?.maxCashBrl).toBe(2500);
    expect(cash?.mode).toBe("cash");

    const miles = parseOffline("GRU pra MAD até 60 000 milhas", now);
    expect(miles?.maxMiles).toBe(60000);
    expect(miles?.mode).toBe("award");
  });
});
