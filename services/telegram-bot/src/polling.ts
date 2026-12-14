import { setTimeout } from "node:timers/promises";
import { type TelegramClient, TelegramApiError } from "./client";

export async function runPolling(client: TelegramClient, handle: (update: unknown) => Promise<void>, signal: AbortSignal,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = (ms, signal) => setTimeout(ms, undefined, { signal })) {
  let offset: number | undefined;
  while (!signal.aborted) {
    try {
      const updates = await client.getUpdates(offset, signal);
      for (const update of updates) {
        if (signal.aborted) return;
        try { await handle(update); }
        catch (error) {
          if (!(error instanceof TelegramApiError) || ![400, 403].includes(error.status)) throw error;
          console.error("Atualização recusada pelo Telegram no polling.");
        }
        offset = update.update_id + 1;
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof TelegramApiError && (error.status === 401 || error.status === 409)) throw error;
      console.error("Falha temporária no polling do Telegram.");
      const delay = error instanceof TelegramApiError ? Math.max(3, error.retryAfter ?? 0) : 3;
      await wait(delay * 1000, signal).catch(error => {
        if (!signal.aborted) throw error;
      });
    }
  }
}
