import { createHmac, timingSafeEqual } from "node:crypto";

export function callbackSecret(token: string, configured = process.env.TELEGRAM_CALLBACK_SECRET) {
  return configured?.trim() || createHmac("sha256", token).update("travel-vision:telegram-callback").digest("hex");
}

function signature(secret: string, chat: string | number, payload: string, scope: string) {
  return createHmac("sha256", secret).update([chat, scope, payload].join(":")).digest().subarray(0, 12);
}

export function signed(secret: string, chat: string | number, payload: string, scope = "consent") {
  return payload + ":" + signature(secret, chat, payload, scope).toString("base64url");
}

export function verify(secret: string, chat: number, data: string, scope = "consent") {
  const separator = data.lastIndexOf(":");
  const mac = data.slice(separator + 1);
  if (separator < 0 || !/^[\w-]{16}$/.test(mac)) return null;
  const payload = data.slice(0, separator);
  return timingSafeEqual(signature(secret, chat, payload, scope), Buffer.from(mac, "base64url")) ? payload : null;
}

// Ações expiram em até dois dias. O rascunho e o consentimento têm TTL próprio de 15 minutos.
export function actionScope(linkId: string, date: Date, offset = 0) {
  return linkId + ":" + (Math.floor(+date / 86_400_000) + offset);
}
