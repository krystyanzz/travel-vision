import { TelegramApiError } from "../../../../../services/telegram-bot/src/client";
import { telegramMode } from "../../../../../services/telegram-bot/src/config";
import { telegramRuntime } from "../../../../../services/telegram-bot/src/runtime";
import { handleWebhook } from "../../../../../services/telegram-bot/src/webhook";

export const runtime = "nodejs";
export const maxDuration = 60;

export function POST(request: Request) {
  const secret = telegramMode() === "webhook" ? process.env.TELEGRAM_WEBHOOK_SECRET ?? "" : "";
  return handleWebhook(request, secret, async update => {
    const { handle } = await telegramRuntime();
    if (!handle) throw new TelegramApiError(503);
    await handle(update);
  }, async () => (await telegramRuntime()).store.state);
}
