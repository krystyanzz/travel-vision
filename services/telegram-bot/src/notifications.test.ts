import { expect, it, vi } from "vitest";
import { parsedAlertDraftSchema } from "../../../src/core/contracts";
import { MemoryMonitoringRepository } from "../../../src/core/db/memoryRepo";
import { MockFlightProvider } from "../../../src/core/providers/mock/mockFlightProvider";
import { MonitoringWorker } from "../../../src/core/scheduler/worker";
import { TelegramClient } from "./client";
import { TelegramNotificationDispatcher } from "./notifications";
import { MemoryBotStore } from "./store";

it("entrega após ingestão, usa o fallback, revoga em 403 e interrompe notificações futuras", async () => {
  const now = new Date("2027-03-10T12:00:00Z");
  const owner = "01234567-1234-4321-8123-123456789abc";
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ok: false, error_code: 404 }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: {} }))
    .mockResolvedValueOnce(Response.json({ ok: false, error_code: 403 }, { status: 403 }));
  const client = new TelegramClient("test", fetcher);
  const dispatcher = new TelegramNotificationDispatcher(repo, store, client, undefined, () => now);
  const mark = vi.spyOn(repo, "markNotification");
  await store.accept(owner, "123", now);
  await repo.createAlert(owner, parsedAlertDraftSchema.parse({
    name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"], departFrom: "2027-03-10", departTo: "2027-03-20",
    cabins: ["business"], mode: "award", minDealScore: 0,
  }), now);
  const worker = new MonitoringWorker(repo, new MockFlightProvider({}, () => now), {
    now: () => now, horizonDays: 1,
    onSnapshotsUpserted: snapshots => dispatcher.onSnapshotsUpserted(snapshots),
  });
  await worker.runOnce();
  const methods = fetcher.mock.calls.map(([input]) => String(input).split("/").at(-1));
  expect(methods).toEqual(["sendRichMessage", "sendMessage", "sendRichMessage"]);
  const payload = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
  expect(payload).toMatchObject({ parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ style: "success" }, { style: "danger" }]] } });
  expect(payload.text).toContain("Dados de demonstração");
  expect(mark.mock.calls.map(call => call[2])).toEqual(expect.arrayContaining(["sent", "failed"]));
  expect((await store.findChat("123"))?.status).toBe("revoked");
  const [route] = await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"] });
  await dispatcher.onSnapshotsUpserted(await repo.routeSnapshots(route.id));
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it.each([429, 503])("retries delivery after Telegram status %s without a new snapshot", async status => {
  let time = Date.parse("2027-03-10T12:00:00Z");
  const now = () => new Date(time);
  const owner = "01234567-1234-4321-8123-123456789abc";
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const client = new TelegramClient("test");
  const { TelegramApiError } = await import("./client");
  const send = vi.spyOn(client, "sendCard").mockRejectedValue(new TelegramApiError(status, 90));
  const dispatcher = new TelegramNotificationDispatcher(repo, store, client, undefined, now);
  await store.accept(owner, "123", now());
  await repo.createAlert(owner, parsedAlertDraftSchema.parse({
    name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"], departFrom: "2027-03-10", departTo: "2027-03-10",
    mode: "cash", minDealScore: 0,
  }), now());
  await new MonitoringWorker(repo, new MockFlightProvider({}, now), {
    now, horizonDays: 1, onSnapshotsUpserted: rows => dispatcher.onSnapshotsUpserted(rows),
  }).runOnce();
  expect(send).toHaveBeenCalledTimes(1);
  time += 89_000;
  await dispatcher.retryPending();
  expect(send).toHaveBeenCalledTimes(1);
  time += 1_000;
  send.mockResolvedValue({});
  await Promise.all([dispatcher.retryPending(), dispatcher.retryPending()]);
  expect(send).toHaveBeenCalledTimes(2);
});


it.each(["https://www.aviasales.com/search/", "https://www.voegol.com.br/itineraries",
  "/api/voos/comprar?de=GRU&para=LIS&ida=2027-03-18"])("recupera, deduplica e envia botão brasileiro para %s", async deepLink => {
  const { LiveSearchCoordinator } = await import("../../../src/core/db/liveSearch");
  const { providerSuccess } = await import("../../../src/core/providers/base");
  const now = new Date("2027-03-10T12:00:00Z");
  const owner = "01234567-1234-4321-8123-123456789abc";
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  const client = new TelegramClient("test");
  const send = vi.spyOn(client, "sendCard").mockResolvedValue({});

  await store.accept(owner, "123", now);
  await repo.createAlert(owner, parsedAlertDraftSchema.parse({
    name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"],
    departFrom: "2027-03-15", departTo: "2027-03-25",
    cabins: ["economy"], mode: "cash", maxCashBrl: 3000, minDealScore: 0,
  }), now);

  // Instance A (web lambda): writes snapshot via LiveSearchCoordinator WITHOUT any in-memory onSnapshots subscriber
  const live = new LiveSearchCoordinator({
    repo,
    economyCash: {
      id: "travelpayouts",
      fetchExploreFares: async () => providerSuccess("travelpayouts", now, [{
        kind: "cash",
        providerId: "travelpayouts",
        sourceKey: "tp-gru-lis-cross-instance",
        deepLink,
        origin: "GRU",
        destination: "LIS",
        departDate: "2027-03-20",
        cabin: "economy",
        price: { amount: 2450, currency: "BRL" },
        operatingCarriers: ["TP"],
        flightNumbers: ["TP88"],
        stops: 0,
        durationMin: 580,
        availability: "unconfirmed",
        isSynthetic: false,
        observedAt: now.toISOString(),
      }], 1),
    },
    now: () => now,
  });
  await live.search(["GRU"], ["LIS"], { cabin: "economy", mode: "cash" });
  expect(send).toHaveBeenCalledTimes(0);

  // Instance B (worker): sweeps recent snapshots from shared repo and delivers exactly once
  const dispatcher = new TelegramNotificationDispatcher(repo, store, client, undefined, () => now);
  await dispatcher.evaluateRecentSnapshots(new Date(now.getTime() - 2 * 3_600_000));
  expect(send).toHaveBeenCalledTimes(1);
  const deliveredCard = send.mock.calls[0][1];
  expect(deliveredCard.fallback).toContain("Tarifa em cache");
  expect(deliveredCard.keyboard?.inline_keyboard[0][0]).toMatchObject({
    url: expect.stringMatching(/^https:\/\/travel-vision\.vercel\.app\/api\/voos\/comprar\?de=GRU&para=LIS/),
  });
  const pauseBtn = deliveredCard.keyboard?.inline_keyboard[0]?.[1];
  expect(pauseBtn).toMatchObject({ text: "Pausar esta rota", style: "danger" });
  expect(pauseBtn && "callback_data" in pauseBtn ? pauseBtn.callback_data : "").toMatch(/^pause:[0-9a-f-]{36}:[\w-]{16}$/i);

  // Second sweep must deduplicate cleanly (0 extra notifications)
  await dispatcher.evaluateRecentSnapshots(new Date(now.getTime() - 2 * 3_600_000));
  expect(send).toHaveBeenCalledTimes(1);
});

async function reservedBatch() {
  const { evaluateAlertsForSnapshots } = await import("../../../src/core/alerts/dedupe");
  const now = new Date("2027-03-10T12:00:00Z");
  const owner = "01234567-1234-4321-8123-123456789abc";
  const repo = new MemoryMonitoringRepository();
  const store = new MemoryBotStore(repo);
  await store.accept(owner, "111", now);
  const rule = await repo.createAlert(owner, parsedAlertDraftSchema.parse({
    name: "LIS", originIatas: ["GRU"], destinationIatas: ["LIS"], mode: "cash",
    departFrom: "2027-03-11", departTo: "2027-03-20", minDealScore: 0,
  }), now);
  await new MonitoringWorker(repo, new MockFlightProvider({}, () => now), { now: () => now, datesPerRun: 4 }).runOnce();
  const [route] = await repo.routeStates({});
  const rows = (await repo.routeSnapshots(route.id)).filter(s => s.fare.kind === "cash");
  const [record] = await evaluateAlertsForSnapshots([rows[0]], repo, now);
  const client = new TelegramClient("test", vi.fn());
  const send = vi.spyOn(client, "sendCard").mockResolvedValue({});
  const later = new Date(+now + 121_000);
  const dispatcher = new TelegramNotificationDispatcher(repo, store, client, undefined, () => later);
  return { repo, owner, now, rule, record, send, later, dispatcher, rows };
}

it("recupera a primeira reserva abandonada após o lease uma única vez", async () => {
  const { dispatcher, send } = await reservedBatch();
  await Promise.all([dispatcher.retryPending(), dispatcher.retryPending()]);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["expired", "price", "paused"])("suprime retry obsoleto (%s)", async reason => {
  const { repo, owner, now, rule, record, later, dispatcher, send, rows } = await reservedBatch();
  await repo.markNotification(owner, record.id, "failed", now, { attempt: 1, retryAt: later });
  if (reason === "expired") later.setTime(Date.parse(rows[0].expiresAt) + 1);
  else await repo.patchAlert(owner, rule.publicId, reason === "price" ? { maxCashBrl: 1 } : { isActive: false }, now);
  await dispatcher.retryPending();
  expect(send).not.toHaveBeenCalled();
  expect((await repo.claimNotificationRetries(new Date(+later + 180_000), 1))).toEqual([]);
});

it("pagina a recuperação de snapshots e reagenda indisponibilidade do banco", async () => {
  const { repo, dispatcher, rows, now, later, send } = await reservedBatch();
  vi.spyOn(repo, "getTelegramLink").mockRejectedValueOnce(new Error("offline"));
  const mark = vi.spyOn(repo, "markNotification");
  expect(await dispatcher.evaluateRecentSnapshots(now, 1)).toBeGreaterThanOrEqual(rows.length);
  expect(mark).toHaveBeenCalledWith(expect.anything(), expect.anything(), "failed", later,
    expect.objectContaining({ retryAt: expect.any(Date) }));
  later.setTime(+later + 61_000);
  await dispatcher.retryPending();
  expect(send).toHaveBeenCalledTimes(rows.length);
});
