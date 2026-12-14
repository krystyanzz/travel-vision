import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createBot } from "./bot";
import { TelegramClient } from "./client";
import { MemoryBotStore, pairingToken } from "./store";
import { MemoryMonitoringRepository } from "../../../src/core/db/memoryRepo";
import { handleWebhook } from "./webhook";

const now = new Date("2026-11-26T12:00:00Z");
const owner = "01234567-1234-4321-8123-123456789abc";
const chat = { id: 111, type: "private" };
const message = (text: string, id = chat.id) => ({ update_id: 1, message: { message_id: 1, chat: { ...chat, id }, text } });
const callback = (data: string, id = chat.id) => ({
  update_id: 2, callback_query: { id: "cb", data, from: { id }, message: { message_id: 5, chat: { ...chat, id } } },
});

describe("Fluxos do bot", () => {
  let repo: MemoryMonitoringRepository;
  let store: MemoryBotStore;
  let sendMessage: MockInstance<TelegramClient["sendMessage"]>;
  let sendDraft: MockInstance<TelegramClient["sendMessageDraft"]>;
  let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
  type Explore = Parameters<typeof createBot>[0]["explore"];
  let explore: ReturnType<typeof vi.fn<Explore>>;
  let handle: ReturnType<typeof createBot>;

  beforeEach(() => {
    repo = new MemoryMonitoringRepository();
    store = new MemoryBotStore(repo);
    fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true, result: {} }));
    const client = new TelegramClient("test", fetcher);
    sendMessage = vi.spyOn(client, "sendMessage");
    sendDraft = vi.spyOn(client, "sendMessageDraft");
    explore = vi.fn<Explore>(async () => ({
      items: [], cache: { status: "miss", providerStatus: "NO_RESULTS", isSynthetic: true },
    }));
    handle = createBot({ client, repo, store, explore, secret: "test", now: () => now, wake: () => {} });
  });

  const lastButton = () => {
    const row = sendMessage.mock.lastCall?.[0].reply_markup?.inline_keyboard[0];
    const button = row?.[0];
    if (!button || !("callback_data" in button)) throw new Error("Callback não encontrado");
    return button.callback_data;
  };

  it("expande /ofertas e orienta para mídias sem texto", async () => {
    await handle(message("/ofertas RIO"));
    expect(explore).toHaveBeenCalledWith("RIO", { origins: ["GIG", "SDU"] });
    await handle({ update_id: 3, message: { message_id: 3, chat, sticker: {} } });
    expect(sendMessage.mock.lastCall?.[0].text).toMatch(/texto/);
  });

  it("vincula só com aceite no chat original e apaga regras em /esquecer", async () => {
    const { token, hash, expiresAt } = pairingToken(now);
    await store.issue(owner, hash, expiresAt);
    await handle(message("/start " + token));
    expect(await store.findChat(String(chat.id))).toBeNull();
    const consent = lastButton();
    expect(Buffer.byteLength(consent)).toBeLessThanOrEqual(64);
    await handle(callback(consent, 222));
    expect(await store.findChat("222")).toBeNull();
    await handle(callback(consent));
    expect(await repo.getTelegramLink(owner)).toMatchObject({ status: "linked", consentAcceptedAt: now.toISOString() });
    expect(await store.pairingOwner(hash, now)).toBeNull();
    await handle(message("de GRU para LIS em março de 2027"));
    const activate = lastButton();
    expect((await repo.listAlerts(owner, 20)).items).toHaveLength(0);
    expect(sendDraft).toHaveBeenCalledWith(expect.objectContaining({ draft_id: expect.any(Number) }));
    await handle(callback(activate));
    await handle(callback(activate));
    expect((await repo.listAlerts(owner, 20)).items).toHaveLength(1);
    await handle(message("/alertas"));
    expect(sendMessage.mock.lastCall?.[0].text).toContain("GRU → LIS");
    const pause = lastButton();
    await handle(callback(pause));
    expect((await repo.listAlerts(owner, 20)).items[0].isActive).toBe(false);
    await handle(message("/alertas"));
    expect(sendMessage.mock.lastCall?.[0].text).toContain("pausado");
    const resume = lastButton();
    expect(resume).toMatch(/^resume:/);
    await handle(callback(resume));
    expect((await repo.listAlerts(owner, 20)).items[0].isActive).toBe(true);
    await handle(message("/esquecer"));
    expect(await repo.getTelegramLink(owner)).toBeNull();
    expect((await repo.listAlerts(owner, 20)).items).toHaveLength(0);
  });

  it("oferece consentimento standalone e usa mensagem final quando rascunho é indisponível", async () => {
    await handle(message("/start"));
    await handle(callback(lastButton()));
    expect(await store.findChat(String(chat.id))).toMatchObject({ status: "linked" });
    fetcher.mockImplementationOnce(async () => Response.json({ ok: false, error_code: 400 }, { status: 400 }));
    await handle(message("de GRU para LIS em março de 2027"));
    expect(sendMessage.mock.lastCall?.[0].reply_markup?.inline_keyboard[0].map(button => button.style))
      .toEqual(["success", "danger"]);
  });

  it("normaliza IATA e diferencia fonte com erro de ausência de resultados", async () => {
    await handle(message("/explorar vix"));
    expect(explore).toHaveBeenCalledWith("VIX");
    expect(sendMessage.mock.lastCall?.[0].text).toContain("Nenhuma oferta");
    explore.mockResolvedValueOnce({ items: [], cache: { status: "miss", providerStatus: "PROVIDER_ERROR", isSynthetic: false } });
    await handle(message("/explorar GRU"));
    expect(sendMessage.mock.lastCall?.[0].text).toContain("indisponível");
  });

  it("revoga quando Telegram retorna 403", async () => {
    await store.accept(owner, String(chat.id), now);
    fetcher.mockResolvedValueOnce(Response.json({ ok: false, error_code: 403 }, { status: 403 }));
    await handle(message("/alertas"));
    expect(await repo.getTelegramLink(owner)).toMatchObject({ status: "revoked" });
  });

  it("invalida desafios cancelados, consumidos e esquecidos antes do aceite", async () => {
    const pending = pairingToken(now);
    await store.issue(owner, pending.hash, pending.expiresAt);
    await handle(message("/start " + pending.token));
    const accept = lastButton();
    const cancel = sendMessage.mock.lastCall![0].reply_markup!.inline_keyboard[0][1];
    if (!("callback_data" in cancel)) throw new Error();
    await handle(callback(cancel.callback_data));
    expect(await store.pairingOwner(pending.hash, now)).toBeNull();
    await handle(callback(accept));
    expect(await store.findChat("111")).toBeNull();
    for (const consume of [true, false]) {
      await handle(message("/start"));
      const stale = lastButton();
      if (consume) await handle(callback(stale));
      await handle(message("/esquecer"));
      await handle(callback(stale));
      expect(await store.findChat("111")).toBeNull();
    }
  });

  it("recusa ações sem assinatura, adulteradas ou antigas", async () => {
    await store.accept(owner, "111", now);
    await handle(message("de GRU para LIS em março de 2027"));
    const activation = lastButton();
    expect(Buffer.byteLength(activation)).toBeLessThanOrEqual(64);
    await handle(callback(activation.split(":").slice(0, 2).join(":")));
    expect((await repo.listAlerts(owner, 10)).items).toHaveLength(0);
    await handle(callback(activation));
    await handle(message("/alertas"));
    const pause = lastButton();
    const { signed, actionScope } = await import("./callbacks");
    const link = (await store.findChat("111"))!;
    const expired = signed("test", 111, pause.slice(0, pause.lastIndexOf(":")), actionScope(link.id, now, -2));
    await handle(callback(expired));
    expect((await repo.listAlerts(owner, 10)).items[0].isActive).toBe(true);
    await handle(callback(pause.replace("pause:", "remove:")));
    expect((await repo.listAlerts(owner, 10)).items[0].isActive).toBe(true);
  });

  it("autentica o webhook antes de chamar o bot", async () => {
    const dispatch = vi.fn(async () => {});
    const request = (secret: string) => new Request("http://localhost/api/telegram/webhook", {
      method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(message("/start")),
    });
    expect((await handleWebhook(request("abc"), "def", dispatch)).status).toBe(401);
    expect((await handleWebhook(request("def"), "", dispatch)).status).toBe(401);
    expect(dispatch).not.toHaveBeenCalled();
    expect((await handleWebhook(request("def"), "def", dispatch)).status).toBe(200);
    expect(dispatch).toHaveBeenCalledWith(message("/start"));
  });
});

it("allows ten parser calls per minute per linked chat", async () => {
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const client = new TelegramClient("test", async () => Response.json({ ok: true, result: {} }));
  const parse = vi.fn(async () => null);
  await store.accept(owner, String(chat.id), now);
  await store.accept("27dcfe1c-1867-42fd-86d5-75449ee4ad1e", "222", now);
  let time = now;
  const handle = createBot({ client, repo, store, explore: vi.fn(), parse, secret: "test", now: () => time, wake: () => {} });
  for (let index = 0; index < 12; index++) await handle(message("GRU para LIS"));
  expect(parse).toHaveBeenCalledTimes(10);
  await handle(message("GRU para LIS", 222));
  expect(parse).toHaveBeenCalledTimes(11);
  time = new Date(now.getTime() + 60_000);
  await handle(message("GRU para LIS"));
  expect(parse).toHaveBeenCalledTimes(12);
});

it("deduplicates concurrent webhook deliveries and acknowledges non-recoverable failures", async () => {
  const { TelegramApiError } = await import("./client");
  const request = (id: number) => new Request("http://localhost/api/telegram/webhook", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "dedupe-test" }, body: JSON.stringify({ update_id: id }),
  });
  const dispatch = vi.fn().mockRejectedValueOnce(new TelegramApiError(400)).mockResolvedValue(undefined);
  const results = await Promise.all([handleWebhook(request(92), "dedupe-test", dispatch),
    handleWebhook(request(92), "dedupe-test", dispatch)]);
  expect(results.map(response => response.status)).toEqual([200, 200]);
  expect((await handleWebhook(request(92), "dedupe-test", dispatch)).status).toBe(200);
  expect(dispatch).toHaveBeenCalledTimes(1);
  dispatch.mockRejectedValueOnce(new TelegramApiError(503));
  expect((await handleWebhook(request(93), "dedupe-test", dispatch)).status).toBe(503);
  expect((await handleWebhook(request(93), "dedupe-test", dispatch)).status).toBe(200);
  expect(dispatch).toHaveBeenCalledTimes(3);
});

it("explains the route pair limit for a broad natural-language request", async () => {
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const client = new TelegramClient("test", async () => Response.json({ ok: true, result: {} }));
  const send = vi.spyOn(client, "sendMessage");
  await store.accept(owner, String(chat.id), now);
  const { parseAlert } = await import("./parser");
  const parse: typeof parseAlert = (text, date) => parseAlert(text, date, { PROVIDER_MODE: "mock" });
  const handle = createBot({ client, repo, store, explore: vi.fn(), parse, secret: "test", now: () => now, wake: () => {} });
  await handle(message("de São Paulo para Europa em março de 2027"));
  expect(send.mock.lastCall?.[0].text).toContain("20 pares de aeroportos");
});

it("aceita o exemplo principal do pop-up com origem, regiao, executiva e teto de milhas", async () => {
  const { parseOffline } = await import("./parser");
  const draft = parseOffline("GRU pra Europa em executiva até 90k milhas", now);
  expect(draft).not.toBeNull();
  expect(draft?.originIatas).toEqual(["GRU"]);
  expect(draft?.destinationIatas).toContain("LIS");
  expect(draft?.cabins).toEqual(["business"]);
  expect(draft?.maxMiles).toBe(90_000);
  expect(draft?.mode).toBe("award");
});

it("avisa cobertura real em modo live sem fonte de milhas/premium e não sugere teto em milhas (E3)", async () => {
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true, result: {} }));
  const client = new TelegramClient("test", fetcher);
  const send = vi.spyOn(client, "sendMessage");
  const edit = vi.spyOn(client, "editMessageText");
  await store.accept(owner, String(chat.id), now);

  const liveCashOnly = {
    mode: "live" as const,
    awardLive: false,
    premiumCashLive: false,
    economyCashLive: true,
    activeAwardProvider: null,
    activeCashProviders: ["travelpayouts"],
  };
  const { parseAlert } = await import("./parser");
  const parse: typeof parseAlert = (text, date) => parseAlert(text, date, { PROVIDER_MODE: "mock" });
  const handle = createBot({
    client,
    repo,
    store,
    explore: vi.fn(),
    parse,
    secret: "test",
    now: () => now,
    wake: () => {},
    capabilities: liveCashOnly,
  });

  // 1. /start já vinculado não sugere exemplo enganoso de milhas
  await handle(message("/start"));
  const startText = send.mock.lastCall?.[0].text ?? "";
  expect(startText).not.toContain("milhas");
  expect(startText).toContain("R$");

  // 2. Pedido de milhas/executiva mostra aviso honesto na revisão, na confirmação e em /alertas
  await handle(message("GRU pra LIS em executiva até 90k milhas em março de 2027"));
  const reviewText = send.mock.lastCall?.[0].text ?? "";
  expect(reviewText).toContain("Aviso:");
  expect(reviewText).toContain("Econômica");
  const activateBtn = send.mock.lastCall?.[0].reply_markup?.inline_keyboard[0]?.[0];
  if (!activateBtn || !("callback_data" in activateBtn)) throw new Error("Botão ativar ausente");

  await handle(callback(activateBtn.callback_data));
  const activatedText = edit.mock.lastCall?.[0].text ?? "";
  expect(activatedText).toContain("Aviso:");
  expect(activatedText).not.toMatch(/^Alerta ativado\./);

  await handle(message("/alertas"));
  expect(send.mock.lastCall?.[0].text).toContain("sem fonte ativa");

  // 3. Pedido em dinheiro econômica (coberto pelo monitoramento programado) ativa sem aviso
  await handle(message("de GRU para LIS em março de 2027 até 2800 reais"));
  const cashReview = send.mock.lastCall?.[0].text ?? "";
  expect(cashReview).not.toContain("Aviso:");
  const cashActivate = send.mock.lastCall?.[0].reply_markup?.inline_keyboard[0]?.[0];
  if (!cashActivate || !("callback_data" in cashActivate)) throw new Error("Botão ativar ausente");
  await handle(callback(cashActivate.callback_data));
  expect(edit.mock.lastCall?.[0].text).toBe("Alerta ativado. Use /alertas para gerenciar suas regras.");
});

it("responde dúvidas abertas via assistente conversacional mantendo contexto e limpando em /esquecer", async () => {
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ ok: true, result: {} }));
  const client = new TelegramClient("test", fetcher);
  const send = vi.spyOn(client, "sendMessage");
  await store.accept(owner, String(chat.id), now);

  const parse = vi.fn(async () => null);
  const answer = vi.fn(async ({ text, history }: { text: string; history?: Array<{ role: string; text: string }> }) => ({
    text: history?.length ? `Seguindo sua dúvida (${history.length} msgs): ${text}` : `Resposta para: ${text}`,
    source: "llm" as const,
    suggestedOrigin: "GRU",
    suggestedDestination: "FCO",
  }));

  const handle = createBot({
    client,
    repo,
    store,
    explore: vi.fn(),
    parse,
    answer,
    secret: "test",
    appBase: "https://travel-vision.vercel.app",
    now: () => now,
    wake: () => {},
  });

  await handle(message("qual melhor mês pra ir pra Roma?"));
  expect(parse).not.toHaveBeenCalled();
  expect(answer).toHaveBeenCalledTimes(1);
  expect(send.mock.lastCall?.[0].text).toContain("Resposta para: qual melhor mês pra ir pra Roma?");
  expect(send.mock.lastCall?.[0].reply_markup?.inline_keyboard[0]?.[0]).toMatchObject({
    text: "Explorar GRU",
    callback_data: "explore:GRU",
  });

  // Segunda mensagem mantém histórico da primeira
  await handle(message("vale transferir Livelo hoje?"));
  expect(answer).toHaveBeenCalledTimes(2);
  expect(send.mock.lastCall?.[0].text).toContain("Seguindo sua dúvida (2 msgs)");

  // /ajuda mostra exemplos de perguntas e alertas
  await handle(message("/ajuda"));
  expect(send.mock.lastCall?.[0].text).toContain("Qual melhor mês pra ir pra Roma?");

  // /esquecer apaga vínculo e histórico conversacional
  await handle(message("/esquecer"));
  await store.accept(owner, String(chat.id), now);
  await handle(message("vale transferir Esfera?"));
  expect(send.mock.lastCall?.[0].text).toBe("Resposta para: vale transferir Esfera?");
});

it("conecta /vi (exige vínculo), /apagar_relato e /promos (público) ao chat", async () => {
  const { MemoryCommunityReportsStore } = await import("../../../src/core/awards/community");
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const client = new TelegramClient("test", async () => Response.json({ ok: true, result: {} }));
  const send = vi.spyOn(client, "sendMessage");
  const community = new MemoryCommunityReportsStore();
  const handle = createBot({
    client, repo, store, explore: vi.fn(), secret: "test", now: () => now, wake: () => {},
    appBase: "https://travel-vision.vercel.app/explorar",
    community: { store: () => community, secret: () => "community-test-secret-0123456789" },
  });
  const lastText = () => send.mock.lastCall?.[0].text ?? "";

  await handle(message("/vi GRU LIS 20/03/2027 smiles 55k 290 executiva"));
  expect(lastText()).toContain("/start");
  expect(community.size).toBe(0);

  await handle(message("/promos"));
  expect(lastText()).toContain("Não há campanha bonificada ativa verificada no momento");
  expect(send.mock.lastCall?.[0].reply_markup?.inline_keyboard[0]?.[0]).toMatchObject({
    url: "https://travel-vision.vercel.app/promocoes",
  });

  await store.accept(owner, String(chat.id), now);
  await handle(message("/vi GRU MIA"));
  expect(lastText()).toContain("Faltou: data, programa, milhas.");
  await handle(message("/vi@TravelVisionBot GRU para LIS 20/03/2027 Smiles 55k 290 executiva"));
  expect(lastText()).toContain("Relato registrado");
  expect(community.size).toBe(1);
  const command = /\/apagar_relato \S+ \S+/.exec(lastText())?.[0];
  expect(command).toBeDefined();
  await handle(message(command!, 222));
  expect(community.size).toBe(1);
  await handle(message(command!));
  expect(lastText()).toContain("Relato apagado");
  expect(community.size).toBe(0);

  await handle(message("/ajuda"));
  expect(lastText()).toContain("/vi GRU LIS");
  expect(lastText()).toContain("/promos");
  await handle(message("/desconhecido"));
  expect(lastText()).toContain("/vi");
});

it("não transfere vínculo revogado nem deixa o chat antigo excluir o novo", async () => {
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  await store.accept(owner, "111", now);
  const old = (await store.findChat("111"))!;
  await store.revoke(old);
  const token = pairingToken(now);
  await store.issue(owner, token.hash, token.expiresAt);
  expect(await store.accept(owner, "222", now, token.hash)).toBe(false);
  await store.unlink(owner, old);
  await store.accept(owner, "222", now);
  expect(await store.unlink(owner, old)).toBe(false);
  expect((await store.findChat("222"))?.status).toBe("linked");
});

it("preserva o vínculo se a limpeza falhar e apaga relatos também no unlink web", async () => {
  const { MemoryCommunityReportsStore } = await import("../../../src/core/awards/community");
  const reports = new MemoryCommunityReportsStore();
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  await store.accept(owner, "111", now);
  const client = new TelegramClient("test", async () => Response.json({ ok: true, result: {} }));
  const sent = vi.spyOn(client, "sendMessage");
  const handle = createBot({ repo, store, client, secret: "test", explore: vi.fn(), now: () => now, wake: () => {},
    community: { store: () => reports, secret: () => "memory-test" } });
  await handle(message("/vi GRU LIS 20/03/2027 smiles 55k"));
  vi.spyOn(reports, "deleteByReporterHashes").mockRejectedValueOnce(new Error("offline"));
  await handle(message("/esquecer"));
  expect(sent.mock.lastCall?.[0].text).toMatch(/não foi possível/i);
  expect(await store.findChat("111")).not.toBeNull();
  expect(reports.size).toBe(1);
  await store.unlink(owner);
  expect(reports.size).toBe(0);
});

it("rejeita corpo excessivo mesmo sem Content-Length", async () => {
  const req = new Request("https://example.org", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "ok" },
    body: JSON.stringify({ update_id: 500, text: "á".repeat(140000) }) });
  expect((await handleWebhook(req, "ok", vi.fn())).status).toBe(413);
});
