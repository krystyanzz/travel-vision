import { callbackSecret } from "./callbacks";
import { setTimeout as delay } from "node:timers/promises";
import type { InputRichBlockParagraph, InputRichBlockTable, InlineKeyboardButton, Update } from "grammy/types";
import { z } from "zod";

export type Button = Pick<InlineKeyboardButton, "text" | "style">
  & ({ url: string } | { callback_data: string });
export interface Keyboard { inline_keyboard: Button[][] }
export interface InputRichMessage { blocks: (InputRichBlockParagraph | InputRichBlockTable)[] }
export interface TelegramCard {
  rich: InputRichMessage;
  fallback: string;
  keyboard?: Keyboard;
}

export class TelegramApiError extends Error {
  constructor(readonly status: number, readonly retryAfter?: number) {
    super("Erro da API do Telegram (" + status + ").");
  }
}

export const unsupportedMessage = (error: unknown) =>
  error instanceof TelegramApiError && [400, 404, 405, 501].includes(error.status);

const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().int().optional(),
  parameters: z.object({ retry_after: z.number().int().positive().optional() }).optional(),
});
const updates = z.array(z.looseObject({ update_id: z.number().int().nonnegative() }));
export const allowedUpdates = ["message", "callback_query"];

export interface BotCommand {
  command: string;
  description: string;
}

export const BOT_COMMANDS: BotCommand[] = [
  { command: "start", description: "Vincular chat e ver exemplos" },
  { command: "explorar", description: "Ver melhores ofertas por aeroporto (ex.: /explorar GRU)" },
  { command: "ofertas", description: "Explorar ofertas por aeroporto ou cidade" },
  { command: "alertas", description: "Listar, pausar ou excluir seus alertas" },
  { command: "vi", description: "Relatar resgate visto (ex.: /vi GRU LIS 20/03/2027 smiles 55k)" },
  { command: "promos", description: "Bônus de transferência ativos (ex.: /promos livelo)" },
  { command: "ajuda", description: "Como tirar dúvidas e criar alertas" },
  { command: "esquecer", description: "Excluir vínculo, alertas e histórico (LGPD)" },
];

const maxLength = 4096;
function bounded(text: string) {
  const end = text.length > maxLength && /[\uD800-\uDBFF]/.test(text[maxLength - 1]) ? maxLength - 1 : maxLength;
  return text.slice(0, end);
}

function validateKeyboard(keyboard?: Keyboard) {
  for (const row of keyboard?.inline_keyboard ?? []) for (const button of row) {
    if ("callback_data" in button) {
      const bytes = Buffer.byteLength(button.callback_data);
      if (bytes < 1 || bytes > 64) throw new RangeError("callback_data deve ter de 1 a 64 bytes.");
    }
  }
}

export class TelegramClient {
  private blockedUntil = 0;

  constructor(private readonly token: string, private readonly fetcher: typeof fetch = fetch,
    private readonly wait: (ms: number, signal: AbortSignal) => Promise<void> =
      (ms, signal) => delay(ms, undefined, { signal })) {}

  get signingKey() { return callbackSecret(this.token); }

  private async call(method: string, body: object, signal = new AbortController().signal, polling = false): Promise<unknown> {
    validateKeyboard((body as { reply_markup?: Keyboard }).reply_markup);
    for (let attempt = 0; ; attempt++) {
      const remaining = this.blockedUntil - Date.now();
      if (remaining > 15_000) throw new TelegramApiError(429, Math.ceil(remaining / 1000));
      if (remaining > 0) await this.wait(remaining, signal);
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(polling ? 40_000 : 8_000)]);
      let response: Response;
      try {
        response = await this.fetcher("https://api.telegram.org/bot" + this.token + "/" + method, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: timeout,
          redirect: "error",
        });
      } catch {
        signal.throwIfAborted();
        throw new TelegramApiError(503);
      }
      const data = envelope.safeParse(await response.json().catch(() => null));
      if (response.ok && data.success && data.data.ok) return data.data.result;
      const status = (data.success ? data.data.error_code : undefined) ?? (response.ok ? 502 : response.status);
      const retryAfter = (data.success ? data.data.parameters?.retry_after : undefined)
        ?? (Number(response.headers.get("Retry-After")) || undefined);
      if (status === 429) {
        const ms = Math.max(1, retryAfter ?? 2 ** (attempt + 1)) * 1000;
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms);
        if (attempt < 2 && ms <= 15_000) continue;
      }
      throw new TelegramApiError(status, retryAfter);
    }
  }

  async sendMessage(body: { chat_id: number | string; text: string; parse_mode?: "HTML"; reply_markup?: Keyboard }) {
    validateKeyboard(body.reply_markup);
    if (body.text.length <= maxLength) return this.call("sendMessage", body);
    // Cartões longos passam para texto simples para nunca dividir tags ou entidades.
    let text = body.parse_mode ? body.text.replace(/<\/?b>/g, "").replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">").replaceAll("&amp;", "&") : body.text;
    while (text.length > maxLength) {
      const chunk = bounded(text);
      await this.call("sendMessage", { chat_id: body.chat_id, text: chunk });
      text = text.slice(chunk.length);
    }
    return this.call("sendMessage", { chat_id: body.chat_id, text, reply_markup: body.reply_markup });
  }

  sendRichMessage(body: { chat_id: number | string; rich_message: InputRichMessage; reply_markup?: Keyboard }) {
    return this.call("sendRichMessage", body);
  }

  sendMessageDraft(body: { chat_id: number; draft_id: number; text: string }) {
    return this.call("sendMessageDraft", { ...body, text: bounded(body.text) });
  }

  editMessageText(body: { chat_id: number; message_id: number; text: string; reply_markup?: Keyboard }) {
    return this.call("editMessageText", { ...body, text: bounded(body.text) });
  }

  answerCallbackQuery(callbackId: string) {
    return this.call("answerCallbackQuery", { callback_query_id: callbackId });
  }

  async getUpdates(offset: number | undefined, signal: AbortSignal): Promise<Pick<Update, "update_id">[]> {
    const result = await this.call("getUpdates", { offset, timeout: 25, allowed_updates: allowedUpdates }, signal, true);
    const parsed = updates.safeParse(result);
    if (!parsed.success) throw new TelegramApiError(502);
    return parsed.data;
  }

  setWebhook(url: string, secret: string) {
    return this.call("setWebhook", { url, secret_token: secret, allowed_updates: allowedUpdates });
  }

  deleteWebhook() {
    return this.call("deleteWebhook", { drop_pending_updates: false });
  }

  setMyCommands(commands: BotCommand[] = BOT_COMMANDS) {
    return this.call("setMyCommands", { commands });
  }

  async sendCard(chatId: string | number, card: TelegramCard) {
    if (card.fallback.length > maxLength) {
      return this.sendMessage({ chat_id: chatId, text: card.fallback, parse_mode: "HTML", reply_markup: card.keyboard });
    }
    const send = (rich_message: InputRichMessage) =>
      this.sendRichMessage({ chat_id: chatId, rich_message, reply_markup: card.keyboard });
    try {
      return await send(card.rich);
    } catch (error) {
      if (!unsupportedMessage(error)) throw error;
      if (error instanceof TelegramApiError && error.status === 400) {
        // Bot API 10.2 supports native tables. Compact spacing arrived in 10.3.
        const blocks = card.rich.blocks.map(block => {
          if (block.type !== "table") return block;
          const { is_compact: _compact, ...table } = block;
          return table;
        });
        try { return await send({ blocks }); }
        catch (retryError) {
          if (!unsupportedMessage(retryError)) throw retryError;
        }
      }
    }
    return this.sendMessage({ chat_id: chatId, text: card.fallback, parse_mode: "HTML", reply_markup: card.keyboard });
  }
}
