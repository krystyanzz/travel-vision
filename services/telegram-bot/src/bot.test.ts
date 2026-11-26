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
