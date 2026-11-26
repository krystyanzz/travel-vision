export const webhookSecretPattern = /^[A-Za-z0-9_-]{1,256}$/;
export const botUsernamePattern = /^[A-Za-z0-9_]{5,32}$/;

export function telegramMode(env: NodeJS.ProcessEnv = process.env): "polling" | "webhook" {
  return env.TELEGRAM_MODE === "webhook" || (!env.TELEGRAM_MODE && env.NODE_ENV === "production") ? "webhook" : "polling";
}

export function explorePage(env: NodeJS.ProcessEnv) {
  try {
    if (!env.APP_BASE_URL) return undefined;
    return new URL("/explorar", env.APP_BASE_URL).href;
  } catch {
    return undefined;
  }
}
