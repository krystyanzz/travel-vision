import { timingSafeEqual } from "node:crypto";
import { z } from "zod";

const update = z.object({ update_id: z.number().int().nonnegative() });

export async function handleWebhook(request: Request, expected: string, dispatch: (input: unknown) => Promise<void>) {
  const actual = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (!b.length || a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: { code: "UNAUTHORIZED", message: "Segredo do webhook inválido." } }, { status: 401 });
  }
  const body: unknown = await request.json().catch(() => null);
  if (!update.safeParse(body).success) {
    return Response.json({ error: { code: "VALIDATION_ERROR", message: "Atualização do Telegram inválida." } }, { status: 400 });
  }
  try {
    await dispatch(body);
    return Response.json({ ok: true });
  } catch {
    console.error("Falha ao processar atualização do Telegram.");
    return Response.json({ error: { code: "INTERNAL_ERROR", message: "Não foi possível processar a atualização." } }, { status: 503 });
  }
}
