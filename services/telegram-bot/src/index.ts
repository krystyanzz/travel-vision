import { WorkerDatabaseConfigurationError } from "../../../src/core/db/workerRole";
import { loadEnvConfig } from "@next/env";
import { telegramMode, webhookSecretPattern } from "./config";
import { BOT_COMMANDS, TelegramApiError, TelegramClient } from "./client";
import { runPolling } from "./polling";
import { telegramRuntime } from "./runtime";

async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
  const env = process.env;
  const mode = telegramMode(env);
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Configure TELEGRAM_BOT_TOKEN.");
  if (mode === "webhook") {
    const secret = env.TELEGRAM_WEBHOOK_SECRET;
    if (!secret || !webhookSecretPattern.test(secret)) throw new Error("Configure TELEGRAM_WEBHOOK_SECRET.");
    const explicitUrl = env.TELEGRAM_WEBHOOK_URL?.trim();
    const url = explicitUrl ? new URL(explicitUrl) : new URL("/api/telegram/webhook", env.APP_BASE_URL);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Configure uma URL HTTPS para o webhook.");
    // Next.js receives updates. This command only registers the endpoint and command menu with Telegram.
    const client = new TelegramClient(env.TELEGRAM_BOT_TOKEN);
    await client.setWebhook(url.href, secret);
    await client.setMyCommands(BOT_COMMANDS).catch(() => {});
    console.log("Webhook e comandos do Telegram registrados.");
    return;
  }
  const { client, handle, close } = await telegramRuntime();
  if (!client || !handle) throw new Error("O bot do Telegram está indisponível.");
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  try {
    await client.setMyCommands(BOT_COMMANDS).catch(() => {});
    const username = env.TELEGRAM_BOT_USERNAME ? ` (@${env.TELEGRAM_BOT_USERNAME})` : "";
    console.log(`Bot do Telegram pronto em modo polling${username}.`);
    await runPolling(client, handle, stop.signal);
  } finally {
    await close();
  }
}

main().catch(error => {
  if (error instanceof WorkerDatabaseConfigurationError) {
    console.error(error.message);
  } else if (error instanceof TelegramApiError && error.status === 409) {
    console.error("Conflito no Telegram. Encerre a outra instância de polling ou remova o webhook ativo.");
  } else {
    console.error("Falha ao iniciar ou executar o bot do Telegram. Verifique o modo e as configurações.");
  }
  process.exitCode = 1;
});
