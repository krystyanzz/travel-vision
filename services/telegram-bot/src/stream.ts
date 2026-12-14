import { randomInt } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { type TelegramClient, TelegramApiError } from "./client";

export async function streamAlert<T>(
  client: TelegramClient,
  chatId: number,
  parse: () => Promise<T>,
  progressDelayMs = 1500,
  messages: { initial: string; progress: string } = {
    initial: "Interpretando seu alerta…",
    progress: "Conferindo a rota, as datas e os limites…",
  },
) {
  const draftId = randomInt(1, 2_147_483_647);
  const draft = (text: string) => client.sendMessageDraft({ chat_id: chatId, draft_id: draftId, text });
  try {
    await draft(messages.initial);
  } catch (error) {
    if (error instanceof TelegramApiError && error.status === 403) throw error;
    return parse();
  }
  const timer = new AbortController();
  const parseResult = Promise.resolve().then(parse);
  const progress = (async () => {
    await setTimeout(progressDelayMs, undefined, { signal: timer.signal });
    await draft(messages.progress);
  })().catch(error => {
    if (!timer.signal.aborted && error instanceof TelegramApiError && error.status === 403) throw error;
  });
  try {
    return await Promise.race([parseResult, progress.then(() => parseResult)]);
  } finally {
    timer.abort();
    await progress;
  }
}
