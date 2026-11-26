import { alertJson, forOwner } from "../../alerts/handler";
import { telegramRuntime } from "../../../../../services/telegram-bot/src/runtime";

export const runtime = "nodejs";

export function DELETE(request: Request) {
  return forOwner(request, async (_repo, ownerId) => {
    const { store } = await telegramRuntime();
    return alertJson({ unlinked: await store.unlink(ownerId) });
  });
}
