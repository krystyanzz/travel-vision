import { setTimeout } from "node:timers/promises";
import { type TelegramClient, TelegramApiError } from "./client";

export async function runPolling(client: TelegramClient, handle: (update: unknown) => Promise<void>, signal: AbortSignal) {
  let offset: number | undefined;
  while (!signal.aborted) {
    try {
      const updates = await client.getUpdates(offset, signal);
      for (const update of updates) {
        if (signal.aborted) return;
        await handle(update);
        offset = update.update_id + 1;
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof TelegramApiError && error.status < 500) throw error;
      console.error("Falha temporária no polling do Telegram.");
      await setTimeout(3000, undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
      });
    }
  }
}
