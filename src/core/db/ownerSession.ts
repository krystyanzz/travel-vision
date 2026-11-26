import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const ownerIdSchema = z.uuid().transform(value => value.toLowerCase());

const cookieName = "tv_owner_session";
const sessionSeconds = 30 * 24 * 3600;
export const epochSeconds = () => Math.floor(Date.now() / 1000);
const sign = (payload: string, secret: string) => createHmac("sha256", secret).update(payload).digest("hex");

export function matchesSignature(payload: string, secret: string, signature: string | undefined) {
  return !!signature && /^[a-f0-9]{64}$/i.test(signature)
    && timingSafeEqual(Buffer.from(sign(payload, secret), "hex"), Buffer.from(signature, "hex"));
}

export function sessionFor(request: Request) {
  const token = request.headers.get("cookie")?.match(/(?:^|;\s*)tv_owner_session=([^;]*)/)?.[1];
  const secret = process.env.SESSION_SECRET;
  if (!secret || !token) return null;
  const [id, exp, hmac, extra] = token.split(".");
  const owner = ownerIdSchema.safeParse(id);
  if (extra !== undefined || !owner.success || !/^\d{1,12}$/.test(exp ?? "")
    || !matchesSignature(id + "." + exp, secret, hmac)) return null;
  return Number(exp) > epochSeconds() ? owner.data : null;
}

export function newOwnerSession(ownerId: string = randomUUID()) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) return null;
  const payload = ownerId + "." + (epochSeconds() + sessionSeconds);
  return { ownerId, cookie: cookieName + "=" + payload + "." + sign(payload, secret)
    + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + sessionSeconds + (process.env.NODE_ENV === "production" ? "; Secure" : "") };
}
