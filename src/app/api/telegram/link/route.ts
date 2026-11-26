import { alertError, alertJson, forOwner } from "../../alerts/handler";
import { botUsernamePattern, telegramMode } from "../../../../../services/telegram-bot/src/config";
import { telegramRuntime } from "../../../../../services/telegram-bot/src/runtime";
import { pairingToken } from "../../../../../services/telegram-bot/src/store";

export const runtime = "nodejs";

export function POST(request: Request) {
  return forOwner(request, async (_repo, ownerId) => {
    const botUsername = process.env.TELEGRAM_BOT_USERNAME;
    if (!botUsername || !botUsernamePattern.test(botUsername) || !process.env.TELEGRAM_BOT_TOKEN) {
      return alertError("PROVIDER_ERROR", "Bot do Telegram indisponível.", 503);
    }
    const { store } = await telegramRuntime();
    const { token, hash, expiresAt } = pairingToken(new Date());
    await store.issue(ownerId, hash, expiresAt);
    return alertJson({ deepLinkUrl: "https://t.me/" + botUsername + "?start=" + token, expiresAt: expiresAt.toISOString(),
      botUsername, mode: telegramMode() });
  });
}
