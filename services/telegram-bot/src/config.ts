export const webhookSecretPattern = /^[A-Za-z0-9_-]{1,256}$/;
export const botUsernamePattern = /^[A-Za-z0-9_]{5,32}$/;

export function telegramMode(env: NodeJS.ProcessEnv = process.env): "polling" | "webhook" {
  return env.TELEGRAM_MODE === "webhook" || (!env.TELEGRAM_MODE && env.NODE_ENV === "production") ? "webhook" : "polling";
}

const defaultOrigin = "https://travel-vision.vercel.app";

export function publicUrl(path: string, base = process.env.APP_BASE_URL): string {
  let origin = defaultOrigin;
  try {
    const url = new URL(base || defaultOrigin);
    if (url.protocol === "https:" && !url.username && !url.password) origin = url.origin;
  } catch { /* configuração inválida usa a origem pública */ }
  const resolved = new URL(path, origin);
  return resolved.origin === origin ? resolved.href : origin + "/explorar";
}

export function explorePage(env: NodeJS.ProcessEnv) {
  return publicUrl("/explorar", env.APP_BASE_URL || defaultOrigin);
}
