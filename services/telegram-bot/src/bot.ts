import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { iataSchema, sqlIdSchema, type ExploreResponse, type ParsedAlertDraft, type ProviderCapabilities } from "../../../src/core/contracts";
import { AlertLimitExceeded, InactiveTelegramLink, type MonitoringRepository } from "../../../src/core/db/repository";
import { type TelegramClient, type Button, type Keyboard, TelegramApiError } from "./client";
import { draftSummary, formatOffers, httpsUrl, offerRow } from "./messages";
import { parseAlert } from "./parser";
import { answerQuestion, classifyMessageIntent, type ChatHistoryEntry } from "./assistant";
import { consentWindow, startTokenPattern, tokenHash, type BotStore, type ChatLink } from "./store";
import { streamAlert } from "./stream";
import { createCommunityCommands, type CommunityDeps } from "./vi";

const privateChat = z.object({ id: z.number().int().positive(), type: z.literal("private") });
const privateMessage = z.object({ chat: privateChat, message_id: z.number().int().positive() });
const updateSchema = z.object({
  update_id: z.number().int().nonnegative(),
  message: privateMessage.extend({ text: z.string().max(4096) }).optional().catch(undefined),
  callback_query: z.object({ id: z.string(), data: z.string().max(64), message: privateMessage,
    from: z.object({ id: z.number().int().positive() }) }).optional().catch(undefined),
});

interface Dependencies {
  client: TelegramClient;
  repo: MonitoringRepository;
  store: BotStore;
  explore(origin: string): Promise<{ items: ExploreResponse["items"];
    cache: Pick<ExploreResponse["cache"], "status" | "providerStatus" | "isSynthetic" | "errorMessage"> }>;
  secret: string;
  wake(): void;
  now?: () => Date;
  parse?: typeof parseAlert;
  answer?: typeof answerQuestion;
  appBase?: string;
  capabilities?: ProviderCapabilities;
  /** Store/segredo do Protocolo Comunitário (`/vi`); padrão: runtime de `src/core/awards/community`. */
  community?: CommunityDeps;
}

function scheduledCoverageNotice(
  rule: Pick<ParsedAlertDraft, "mode" | "cabins" | "maxMiles" | "programs">,
  capabilities?: ProviderCapabilities,
): string | null {
  if (!capabilities || capabilities.mode !== "live") return null;
  const awardOnly = rule.mode === "award";
  const wantsAward = awardOnly || (rule.mode === "both" && (rule.maxMiles != null || rule.programs.length > 0));
  const missingAward = wantsAward && !capabilities.awardLive;
  const premiumOnly = rule.cabins.length > 0 && rule.cabins.every((cabin) => cabin !== "economy");
  const missingPremium = premiumOnly && !capabilities.premiumCashLive;
  if (missingAward && missingPremium) {
    return "Aviso: o monitoramento programado hoje vigia tarifas reais em dinheiro (Econômica). Resgates em milhas e cabines premium ainda não têm monitoramento automático ativo.";
  }
  if (missingAward) {
    return awardOnly
      ? "Aviso: o monitoramento programado hoje acompanha tarifas reais em dinheiro (Econômica). Assentos em milhas ainda não têm fonte ativa — este alerta só disparará quando uma fonte de milhas for conectada."
      : "Aviso: hoje o monitoramento programado acompanha tarifas reais em dinheiro (Econômica); assentos em milhas ainda não têm fonte ao vivo.";
  }
  if (missingPremium) {
    return "Aviso: cabines Executiva/Primeira/Premium ainda não têm monitoramento automático contínuo; hoje o robô vigia tarifas reais em Econômica.";
  }
  return null;
}

function isRuleUncovered(
  rule: Pick<ParsedAlertDraft, "mode" | "cabins">,
  capabilities?: ProviderCapabilities,
): boolean {
  if (!capabilities || capabilities.mode !== "live") return false;
  if (rule.mode === "award" && !capabilities.awardLive) return true;
  if (rule.cabins.length > 0 && rule.cabins.every((cabin) => cabin !== "economy") && !capabilities.premiumCashLive) return true;
  return false;
}

const buttonRow = (accept: string, cancel: string, text: string): Keyboard => ({
  inline_keyboard: [[{ text, callback_data: accept, style: "success" },
    { text: "Cancelar", callback_data: cancel, style: "danger" }]],
});

export function createBot({ client, repo, store, explore, secret, wake, now = () => new Date(), parse = parseAlert, answer = answerQuestion, appBase, capabilities, community }: Dependencies) {
  const cashOnlyLive = capabilities?.mode === "live" && !capabilities.awardLive;
  const send = (chat: number, text: string, reply_markup?: Keyboard) => client.sendMessage({ chat_id: chat, text, reply_markup });
  const sign = (chat: number, payload: string) => createHmac("sha256", secret).update(chat + ":" + payload).digest().subarray(0, 12);
  const signed = (chat: number, payload: string) => payload + ":" + sign(chat, payload).toString("base64url");
  const verify = (chat: number, data: string) => {
    const separator = data.lastIndexOf(":");
    const signature = data.slice(separator + 1);
    if (separator < 0 || !/^[\w-]{16}$/.test(signature)) return null;
    const payload = data.slice(0, separator);
    return timingSafeEqual(sign(chat, payload), Buffer.from(signature, "base64url")) ? payload : null;
  };
  const consent = "Para criar e enviar alertas, o Travel Vision guarda o identificador do chat, as suas preferências "
    + "e a data do aceite. Quando a análise externa estiver habilitada, o texto do pedido pode ser processado "
    + "por um serviço de IA. Envie apenas detalhes da viagem. Use /esquecer para excluir o vínculo, os alertas e o histórico de envios.";
  const onboarding = "Use /start para aceitar os termos e criar alertas.";
  const expired = "Esta confirmação expirou ou já foi usada. Envie um novo pedido.";
  const communityCommands = createCommunityCommands({ send, now, appBase, community });

  async function start(chat: number, token: string | undefined, link: ChatLink | null) {
    if (token && (!startTokenPattern.test(token) || !await store.pairingOwner(tokenHash(token), now()))) {
      await send(chat, "Link inválido ou expirado. Gere outro link no Travel Vision.");
      return;
    }
    if (!token && link?.status === "linked") {
      await send(
        chat,
        cashOnlyLive
          ? "Seu chat já está vinculado. Você pode tirar dúvidas de viagem (ex.: “Qual melhor mês pra ir pra Roma?”), pedir um alerta (ex.: “Me avise de GRU para LIS em março até R$ 3.000”) ou usar /alertas."
          : "Seu chat já está vinculado. Você pode tirar dúvidas sobre destinos e milhas (ex.: “Qual melhor mês pra ir pra Roma?”), pedir um alerta (ex.: “Me avise de GRU para LIS em março, até 60 mil milhas”) ou usar /alertas.",
      );
      return;
    }
    const challenge = token ? "p:" + token : "s:" + Math.floor(now().getTime() / 1000).toString(36);
    await send(chat, consent, buttonRow(signed(chat, challenge), "cancel", "Aceitar e vincular"));
  }

  async function showAlerts(chat: number, link: ChatLink, cursor?: string) {
    const size = 5;
    const rules = [];
    let nextCursor = cursor;
    // Read bounded pages so long histories do not block the bot.
    for (let page = 0; page < 3 && rules.length < size; page++) {
      const result = await repo.listAlerts(link.ownerId, size - rules.length, nextCursor);
      rules.push(...result.items.filter(rule => rule.telegramLinkId === link.id));
      nextCursor = result.nextCursor ?? undefined;
      if (!nextCursor) break;
    }
    const rows: Button[][] = rules.map((rule, index) => [
      rule.isActive
        ? { text: "Pausar " + (index + 1), callback_data: "pause:" + rule.publicId, style: "danger" as const }
        : { text: "Retomar " + (index + 1), callback_data: "resume:" + rule.publicId, style: "success" as const },
      { text: "Excluir " + (index + 1), callback_data: "remove:" + rule.publicId, style: "danger" as const },
    ]);
    if (nextCursor) rows.push([{ text: "Próxima página", callback_data: "list:" + nextCursor, style: "success" }]);
    await send(chat, rules.length ? "Seus alertas\n\n" + rules.map((rule, index) =>
      (index + 1) + ". " + rule.name + " · até " + rule.departTo
      + (rule.isActive ? (isRuleUncovered(rule, capabilities) ? " · sem fonte ativa" : "") : " · pausado")).join("\n")
      : nextCursor ? "Nenhum alerta nesta página." : "Você não tem alertas cadastrados.",
    rows.length ? { inline_keyboard: rows } : undefined);
  }

  async function showExplore(chat: number, code: string | undefined) {
    const origin = iataSchema.safeParse(code);
    if (!origin.success) {
      await send(chat, "Informe o aeroporto de saída. Exemplo: /explorar VIX");
      return;
    }
    const { items, cache } = await explore(origin.data);
    if (!items.length) {
      await send(chat, cache.errorMessage ?? (cache.providerStatus === "PROVIDER_ERROR"
        ? "Fonte temporariamente indisponível." : "Nenhuma oferta no cache para saídas de " + origin.data + "."));
      return;
    }
    const url = httpsUrl(items[0].deepLink) ?? (appBase ? httpsUrl(new URL("/explorar", appBase).href) : undefined);
    const note = [cache.isSynthetic ? "Dados de demonstração." : undefined,
      cache.errorMessage ?? (cache.status === "stale" ? "Dados do último registro em cache." : undefined)].filter(Boolean).join(" ");
    await client.sendCard(chat, formatOffers("Melhores ofertas saindo de " + origin.data, items.map(offerRow), url
      ? [{ text: "Ver oferta", style: "success", url }] : [], note));
  }

  const parserCalls = new Map<number, number>();
  let parserWindow = -1;
  const chatHistory = new Map<number, { updatedAt: number; turns: ChatHistoryEntry[] }>();
  const historyTtlMs = 15 * 60_000;

  function readHistory(chat: number): ChatHistoryEntry[] {
    const entry = chatHistory.get(chat);
    if (!entry) return [];
    if (now().getTime() - entry.updatedAt > historyTtlMs) {
      chatHistory.delete(chat);
      return [];
    }
    return entry.turns;
  }

  function appendHistory(chat: number, userText: string, assistantText: string) {
    const prev = readHistory(chat);
    const turns: ChatHistoryEntry[] = [
      ...prev.slice(-4),
      { role: "user", text: userText.slice(0, 600) },
      { role: "assistant", text: assistantText.slice(0, 1000) },
    ];
    if (chatHistory.size >= 500 && !chatHistory.has(chat)) {
      const oldest = chatHistory.keys().next().value;
      if (oldest !== undefined) chatHistory.delete(oldest);
    }
    chatHistory.set(chat, { updatedAt: now().getTime(), turns });
  }

  async function replyWithAssistant(chat: number, text: string) {
    const history = readHistory(chat);
    const result = await streamAlert(
      client,
      chat,
      () => answer({ text, now: now(), history, capabilities, explore }),
      1500,
      { initial: "Pensando na sua dúvida…", progress: "Consultando preços e regras…" },
    );
    if (result.source !== "guard") {
      appendHistory(chat, text, result.text);
    }
    const buttons: Button[] = [];
    if (result.suggestedOrigin && iataSchema.safeParse(result.suggestedOrigin).success) {
      buttons.push({
        text: "Explorar " + result.suggestedOrigin,
        callback_data: "explore:" + result.suggestedOrigin,
        style: "success",
      });
    }
    const siteUrl = appBase ? httpsUrl(new URL("/explorar", appBase).href) : undefined;
    if (siteUrl && (result.suggestedOrigin || result.suggestedDestination)) {
      buttons.push({ text: "Abrir radar", style: "success", url: siteUrl });
    }
    await send(chat, result.text, buttons.length ? { inline_keyboard: [buttons] } : undefined);
  }

  async function parseMessage(chat: number, text: string, link: ChatLink) {
    const window = Math.floor(now().getTime() / 60_000);
    if (window !== parserWindow) {
      parserCalls.clear();
      parserWindow = window;
    }
    const calls = parserCalls.get(chat) ?? 0;
    if (calls >= 10 || (!calls && parserCalls.size >= 10_000)) {
      if (calls === 10) {
        parserCalls.set(chat, calls + 1);
        await send(chat, "Limite de mensagens atingido. Aguarde um minuto.");
      }
      return;
    }
    parserCalls.set(chat, calls + 1);
    if (classifyMessageIntent(text) === "question") {
      await replyWithAssistant(chat, text);
      return;
    }
    const draft = await streamAlert(client, chat, () => parse(text, now())).catch(async error => {
      if (!(error instanceof AlertLimitExceeded)) throw error;
      await send(chat, error.message);
      return undefined;
    });
    if (draft === undefined) return;
    if (!draft) {
      await replyWithAssistant(chat, text);
      return;
    }
    const id = await store.saveDraft(link, draft, now());
    const coverage = scheduledCoverageNotice(draft, capabilities);
    if (id) {
      await send(
        chat,
        "Revise seu alerta\n\n" + draftSummary(draft) + (coverage ? "\n\n" + coverage : ""),
        buttonRow("activate:" + id, "discard:" + id, "Ativar alerta"),
      );
    }
  }

  async function acknowledge(chat: number, messageId: number, text: string) {
    try {
      await client.editMessageText({ chat_id: chat, message_id: messageId, text, reply_markup: { inline_keyboard: [] } });
    } catch (error) {
      if (!(error instanceof TelegramApiError) || error.status !== 400) throw error;
    }
  }

  async function handleCallback(chat: number, messageId: number, data: string, link: ChatLink | null) {
    const payload = verify(chat, data);
    if (payload?.startsWith("p:") || payload?.startsWith("s:")) {
      const value = payload.slice(2);
      const date = now();
      let ownerId: string | null;
      let hash: string | undefined;
      if (payload.startsWith("p:")) {
        if (!startTokenPattern.test(value)) return;
        hash = tokenHash(value);
        ownerId = await store.pairingOwner(hash, date);
      } else {
        const issuedAt = parseInt(value, 36) * 1000;
        if (!Number.isSafeInteger(issuedAt) || date.getTime() - issuedAt >= consentWindow || issuedAt > date.getTime()) {
          await acknowledge(chat, messageId, expired);
          return;
        }
        ownerId = link?.ownerId ?? randomUUID();
      }
      const accepted = ownerId && await store.accept(ownerId, String(chat), date, hash);
      await acknowledge(chat, messageId, accepted
        ? "Chat vinculado! Pode tirar dúvidas sobre viagens e milhas, pedir alertas em português ou usar /explorar GRU."
        : "Pareamento indisponível. Confira se o link ainda é válido e se o chat e a conta estão disponíveis para vinculação.");
      return;
    }
    if (data === "cancel") {
      await acknowledge(chat, messageId, "Vinculação cancelada.");
      return;
    }
    if (data === "ignore") {
      await acknowledge(chat, messageId, "Oferta ignorada.");
      return;
    }
    if (data.startsWith("explore:")) {
      await showExplore(chat, data.slice("explore:".length));
      return;
    }
    if (link?.status !== "linked") {
      await send(chat, onboarding);
      return;
    }
    const [action, id] = data.split(":");
    if (action === "list" && sqlIdSchema.safeParse(id).success) {
      await showAlerts(chat, link, id);
      return;
    }
    if (!z.uuid().safeParse(id).success) return;
    if (action === "activate") {
      const date = now();
      const draft = await store.readDraft(link, id, date);
      if (!draft) {
        await acknowledge(chat, messageId, expired);
        return;
      }
      try {
        await repo.createAlert(link.ownerId, draft, date, { publicId: id, telegramLinkId: link.id });
      } catch (error) {
        if (!(error instanceof InactiveTelegramLink) && !(error instanceof AlertLimitExceeded)) throw error;
        await acknowledge(chat, messageId, error instanceof AlertLimitExceeded ? error.message : expired);
        return;
      }
      wake();
      const coverage = scheduledCoverageNotice(draft, capabilities);
      await acknowledge(
        chat,
        messageId,
        coverage
          ? "Alerta salvo. " + coverage + " Use /alertas para gerenciar suas regras."
          : "Alerta ativado. Use /alertas para gerenciar suas regras.",
      );
    } else if (action === "discard") {
      const cancelled = await store.cancelDraft(link, id);
      await acknowledge(chat, messageId, cancelled ? "Rascunho descartado." : expired);
    } else if (action === "pause" || action === "resume" || action === "remove") {
      try {
        const changed = action === "pause"
          ? await repo.patchAlert(link.ownerId, id, { isActive: false }, now())
          : action === "resume"
            ? await repo.patchAlert(link.ownerId, id, { isActive: true }, now())
            : await repo.deleteAlert(link.ownerId, id);
        if (action === "resume" && changed) wake();
        await acknowledge(
          chat,
          messageId,
          changed
            ? action === "pause"
              ? "Alerta pausado. Use /alertas quando quiser retomar."
              : action === "resume"
                ? "Alerta retomado. Volto a vigiar esta rota."
                : "Alerta excluído."
            : "Alerta indisponível.",
        );
      } catch (error) {
        if (!(error instanceof AlertLimitExceeded)) throw error;
        await acknowledge(chat, messageId, error.message);
      }
    }
  }

  return async (input: unknown) => {
    const update = updateSchema.safeParse(input);
    if (!update.success) return;
    const { message, callback_query: callback } = update.data;
    const chat = callback?.message.chat.id ?? message?.chat.id;
    if (chat === undefined || (callback && callback.from.id !== chat)) return;
    let link: ChatLink | null = null;
    try {
      if (callback) {
        try { await client.answerCallbackQuery(callback.id); }
        catch (error) {
          if (!(error instanceof TelegramApiError) || error.status !== 400) throw error;
        }
      }
      link = await store.findChat(String(chat));
      if (callback) {
        await handleCallback(chat, callback.message.message_id, callback.data, link);
        return;
      }
      const text = message?.text.trim();
      if (!text) return;
      const [command, argument] = text.split(/\s+/, 2);
      const rest = text.slice(command.length).trim();
      switch (command.toLowerCase().split("@")[0]) {
        case "/start": await start(chat, argument, link); return;
        case "/ajuda":
        case "/help":
          await send(
            chat,
            [
              "Como usar o Travel Vision no Telegram:",
              "",
              "• Tire dúvidas livres: “Qual melhor mês pra ir pra Roma?” ou “Vale transferir Livelo hoje?”",
              cashOnlyLive
                ? "• Crie alertas: “Me avise de GRU para LIS em março até R$ 3.000”"
                : "• Crie alertas: “Me avise de GRU para LIS em março até R$ 3.000 ou 60k milhas”",
              "• /explorar GRU — melhores ofertas em cache saindo do seu aeroporto",
              "• /alertas — listar, pausar ou excluir seus alertas",
              "• /vi GRU LIS 20/03/2027 smiles 55k 290 — relatar um resgate que você viu (anônimo)",
              "• /apagar_relato <id> <recibo> — apagar seu relato na hora (LGPD)",
              "• /promos livelo — bônus de transferência ativos e faixas históricas",
              "• /esquecer — apagar vínculo, alertas e histórico (LGPD)",
            ].join("\n"),
          );
          return;
        case "/esquecer":
          chatHistory.delete(chat);
          await communityCommands.eraseAllForChat(chat);
          if (link) await store.unlink(link.ownerId, link);
          await send(chat, "O vínculo, os alertas, os relatos e o histórico deste chat foram excluídos do Travel Vision.");
          return;
        case "/explorar": await showExplore(chat, argument); return;
        case "/alertas":
          if (link?.status === "linked") await showAlerts(chat, link);
          else await send(chat, onboarding);
          return;
        case "/vi":
          if (link?.status === "linked") await communityCommands.report(chat, rest);
          else await send(chat, "Para relatar resgates, aceite os termos primeiro com /start.");
          return;
        case "/apagar_relato": await communityCommands.erase(chat, rest); return;
        case "/promos": await communityCommands.promos(chat, rest); return;
      }
      if (command.startsWith("/")) await send(chat, "Comandos: /start, /ajuda, /alertas, /explorar GRU, /vi, /promos e /esquecer.");
      else if (link?.status === "linked") await parseMessage(chat, text, link);
      else await send(chat, onboarding);
    } catch (error) {
      if (!(error instanceof TelegramApiError) || error.status !== 403) throw error;
      const current = link ?? await store.findChat(String(chat));
      if (current?.status === "linked") await store.revoke(current);
    }
  };
}
