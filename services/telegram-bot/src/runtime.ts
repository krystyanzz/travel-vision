import { createHmac } from "node:crypto";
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
  if (store instanceof PostgresBotStore) await store.verifyWorkerRole().catch(async error => { await store.close(); throw error; });
  if (!store) throw new Error("Armazenamento Telegram indisponível.");
  const token = env.TELEGRAM_BOT_TOKEN;
  const client = token ? new TelegramClient(token) : null;
  let retries: ReturnType<typeof setInterval> | undefined;
  if (client) {
    const dispatcher = new TelegramNotificationDispatcher(repo, store, client, httpsUrl(explorePage(env)));
    subscribeSnapshots(snapshots => dispatcher.onSnapshotsUpserted(snapshots));
    if (repo instanceof MemoryMonitoringRepository) {
      retries = setInterval(() => void dispatcher.retryPending()
        .catch(() => console.error("Falha ao consultar retentativas do Telegram.")), 30_000);
      retries.unref();
    }
  }
  const handle = client && token ? createBot({ client, repo, store, secret: env.TELEGRAM_CALLBACK_SECRET?.trim() || createHmac("sha256", token).update("travel-vision:telegram-callback").digest("hex"), wake, appBase: explorePage(env),
    explore: origin => exploreCached(repo, synthetic, { origins: [origin], mode: "both", limit: 5 }),
  }) : null;
  return { client, handle, store, async close() {
    clearInterval(retries);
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
