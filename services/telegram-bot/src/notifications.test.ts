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
