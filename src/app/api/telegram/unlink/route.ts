import { alertJson, forOwner } from "../../alerts/handler";
import { telegramRuntime } from "../../../../../services/telegram-bot/src/runtime";

export const runtime = "nodejs";

export function DELETE(request: Request) {
  return forOwner(request, async (_repo, ownerId) => {
    const { store } = await telegramRuntime();
    const response = alertJson({ unlinked: await store.unlink(ownerId) });
    response.headers.append("Set-Cookie", "tv_owner_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
      + (process.env.NODE_ENV === "production" ? "; Secure" : ""));
    return response;
  });
}
