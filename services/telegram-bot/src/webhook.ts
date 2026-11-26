import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { TelegramApiError } from "./client";

const seen = new Map<string, { expiresAt: number; acknowledged: Promise<boolean> }>();
const ttlMs = 15 * 60_000;
const maxUpdates = 10_000;
const update = z.object({ update_id: z.number().int().nonnegative() });

export async function handleWebhook(request: Request, expected: string, dispatch: (input: unknown) => Promise<void>) {
  const actual = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (!b.length || a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: { code: "UNAUTHORIZED", message: "Segredo do webhook inválido." } }, { status: 401 });
  }
  const body: unknown = await request.json().catch(() => null);
  const parsed = update.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: { code: "VALIDATION_ERROR", message: "Atualização do Telegram inválida." } }, { status: 400 });
  }
  const now = Date.now();
  while (seen.size) {
    const oldest = seen.entries().next().value;
    if (!oldest || oldest[1].expiresAt > now) break;
    seen.delete(oldest[0]);
  }
  const key = createHash("sha256").update(expected).digest("hex") + ":" + parsed.data.update_id;
  let entry = seen.get(key);
  if (!entry) {
    if (seen.size >= maxUpdates) return Response.json({ ok: false }, { status: 503 });
    const acknowledged = Promise.resolve().then(async () => {
      try {
        await dispatch(body);
        return true;
      } catch (error) {
        console.error("Falha ao processar atualização do Telegram.");
        return error instanceof TelegramApiError && error.status >= 400 && error.status < 500 && error.status !== 429;
      }
    });
    entry = { expiresAt: now + ttlMs, acknowledged };
    seen.set(key, entry);
  }
  if (await entry.acknowledged) return Response.json({ ok: true });
  if (seen.get(key) === entry) seen.delete(key);
  return Response.json({ error: { code: "INTERNAL_ERROR", message: "Não foi possível processar a atualização." } }, { status: 503 });
}
