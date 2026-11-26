import { monitoringRuntime } from "../../../src/core/db/runtime";
import { MemoryMonitoringRepository } from "../../../src/core/db/memoryRepo";
import { exploreCached } from "../../../src/core/db/explore";
import { createBot } from "./bot";
import { TelegramClient } from "./client";
import { PostgresBotStore } from "./postgres-store";
import { MemoryBotStore } from "./store";
import { TelegramNotificationDispatcher } from "./notifications";
import { explorePage } from "./config";
import { httpsUrl } from "./messages";

async function initialize() {
  const env = process.env;
  const { repo, synthetic, wake, subscribeSnapshots } = await monitoringRuntime();
  const store = env.DATABASE_URL ? new PostgresBotStore(env)
    : repo instanceof MemoryMonitoringRepository ? new MemoryBotStore(repo) : null;
  if (!store) throw new Error("Armazenamento Telegram indisponível.");
  const token = env.TELEGRAM_BOT_TOKEN;
  const client = token ? new TelegramClient(token) : null;
  if (client) {
    const dispatcher = new TelegramNotificationDispatcher(repo, store, client, httpsUrl(explorePage(env)));
    subscribeSnapshots(snapshots => dispatcher.onSnapshotsUpserted(snapshots));
  }
  const handle = client && token ? createBot({ client, repo, store, secret: token, wake, appBase: explorePage(env),
    explore: origin => exploreCached(repo, synthetic, { origins: [origin], mode: "both", limit: 5 }),
  }) : null;
  return { client, handle, store, async close() {
    if (store instanceof PostgresBotStore) await store.close();
    await repo.close();
  } };
}

const scope = globalThis as typeof globalThis & { travelVisionTelegram?: ReturnType<typeof initialize> };
export function telegramRuntime() {
  scope.travelVisionTelegram ??= initialize().catch(error => {
    delete scope.travelVisionTelegram;
    throw error;
  });
  return scope.travelVisionTelegram;
}
