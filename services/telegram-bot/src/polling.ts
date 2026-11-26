import { setTimeout } from "node:timers/promises";
import { type TelegramClient, TelegramApiError } from "./client";

export async function runPolling(client: TelegramClient, handle: (update: unknown) => Promise<void>, signal: AbortSignal) {
  let offset: number | undefined;
  while (!signal.aborted) {
    try {
      const updates = await client.getUpdates(offset, signal);
      for (const update of updates) {
        if (signal.aborted) return;
        try { await handle(update); }
        catch { console.error("Falha ao processar atualização do Telegram no polling."); }
        offset = update.update_id + 1;
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof TelegramApiError && (error.status === 401 || error.status === 409)) throw error;
      console.error("Falha temporária no polling do Telegram.");
      const delay = error instanceof TelegramApiError ? Math.max(3, error.retryAfter ?? 0) : 3;
      await setTimeout(delay * 1000, undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
      });
    }
  }
}
