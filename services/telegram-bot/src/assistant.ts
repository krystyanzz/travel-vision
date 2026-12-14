import { z } from "zod";
import { METRO_AREAS } from "../../../src/core/airportsDb";
import { norm } from "../../../src/core/assistant/lexicon";
import { parse } from "../../../src/core/assistant/parse";
import { homeBreakEven } from "../../../src/components/homeFare";
import { salesEnd } from "../../../src/core/search/query";
import type { ExploreQuery, ExploreResponse, ProviderCapabilities } from "../../../src/core/contracts";
import { PROGRAM_CPM_BENCHMARKS } from "../../../src/core/cpm/benchmarks";
import { listTransferPromos } from "../../../src/core/awards/promos";
import { PROGRAMS, TRANSFER_ROUTES, programName, routesFrom } from "../../../src/core/miles/programs";
import { filterAssistantLinks, offerDetails } from "./messages";
import { sensitiveInput, normalizeTravelText, monthEnd } from "./parser";

export type MessageIntent = "alert" | "question";

export interface ChatHistoryEntry {
  role: "user" | "assistant";
  text: string;
}

type ExploreFilters = Pick<ExploreQuery, "origins" | "destinations" | "departFrom" | "departTo" | "cabin" | "directOnly">;
export type ExploreLookup = (origin: string, filters?: ExploreFilters) => Promise<{
  items: ExploreResponse["items"];
  cache: Pick<ExploreResponse["cache"], "status" | "providerStatus" | "isSynthetic" | "errorMessage">;
}>;

export interface AnswerQuestionInput {
  text: string;
  now: Date;
  history?: ChatHistoryEntry[];
  capabilities?: ProviderCapabilities;
  explore?: ExploreLookup;
  env?: Record<string, string | undefined>;
  fetcher?: typeof fetch;
}

export interface ConversationAnswer {
  text: string;
  source: "llm" | "fallback" | "guard";
  suggestedOrigin?: string;
  suggestedDestination?: string;
}

const EXPLICIT_ALERT_INTENT =
  /\b(?:me\s+avis[ae]|avis[ae](?:-me)?|cri(?:e|ar)\s+(?:um\s+)?alerta|alerta\s+d[eo]|vigi(?:e|ar)|monitor(?:e|ar)|acompanh(?:e|ar)|quando\s+(?:baixar|cair|ficar|estiver|aparecer))\b/i;

const QUESTION_INTENT =
  /\?$|^(?:oi|ola|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|ei|fala|salve|ajuda|help|como|qual|quais|quando|quanto|quantos|quantas|onde|por\s*que|porque|vale|compensa|posso|consigo|melhor|dica|dicas|explica|explique|o\s+que|tem\s+voo|existe|queria\s+saber|me\s+diz|me\s+fala|preciso\s+de\s+ajuda)\b|\b(?:melhor\s+(?:mes|epoca|temporada|programa|cartao|jeito|forma)|vale\s+(?:a\s+pena|transferir|usar|emitir)|compensa\s+(?:transferir|usar|comprar|emitir)|o\s+que\s+(?:e|faz|voce)|como\s+(?:funciona|usar|fazer|emitir|transferir|acumular)|transfere\s+(?:pra|para))\b/i;

export function classifyMessageIntent(text: string): MessageIntent {
  const normalized = norm(text).trim();
  if (!normalized) return "question";
  if (EXPLICIT_ALERT_INTENT.test(normalized)) return "alert";
  if (text.trim().endsWith("?") || QUESTION_INTENT.test(normalized)) return "question";
  return "alert";
}

const defaults = {
  openai: "gpt-4o-mini",
  gemini: "gemini-flash-lite-latest",
  anthropic: "claude-haiku-4-5",
} as const;

const providerSchema = z.enum(["openai", "gemini", "anthropic"]);

const outputSchemas = {
  openai: z
    .object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })) })
    .transform((result) => result.choices[0]?.message.content),
  gemini: z
    .object({
      candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string() })) }) })),
    })
    .transform((result) => result.candidates[0]?.content.parts.map((part) => part.text).join("")),
  anthropic: z
    .object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })) })
    .transform((result) =>
      result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join(""),
    ),
};

const BANK_PATTERNS: Array<{ id: string; pattern: RegExp }> = [
  { id: "livelo", pattern: /\blivelo\b/ },
  { id: "esfera", pattern: /\besfera\b/ },
  { id: "c6_atomos", pattern: /\b(?:c6|atomos)\b/ },
  { id: "itau", pattern: /\b(?:itau|iupp)\b/ },
];

const GREETING_PATTERN = /^(?:oi|ola|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|ei|fala|salve|ajuda|help|o\s+que\s+voce\s+faz|como\s+funciona)\b/i;

function formatBrl(value: number): string {
  return "R$ " + Math.round(value).toLocaleString("pt-BR");
}

function formatCpm(value: number): string {
  return "R$ " + value.toFixed(2).replace(".", ",");
}

function expandIatas(code?: string): string[] {
  if (!code) return [];
  return METRO_AREAS[code]?.airports ?? [code];
}

function buildBenchmarksSummary(): string {
  return Object.entries(PROGRAM_CPM_BENCHMARKS)
    .map(([id, cpm]) => `${programName(id)}: ${formatCpm(cpm)}/milheiro`)
    .join("; ");
}

function buildTransfersSummary(): string {
  const banks = PROGRAMS.filter((p) => p.kind === "banco");
  return banks
    .map((bank) => {
      const routes = routesFrom(bank.id)
        .map((r) => `${programName(r.to)} (${r.ratioLabel}${r.minPoints ? `, mín. ${r.minPoints.toLocaleString("pt-BR")}` : ""})`)
        .join(", ");
      const extra = bank.id === "livelo" ? " [parceria direta com TAP foi encerrada]" : "";
      return `- ${bank.name}: ${routes}${extra}`;
    })
    .join("\n");
}

export function buildSystemPrompt(
  now: Date,
  capabilities?: ProviderCapabilities,
  cachedContext?: string,
): string {
  const today = now.toISOString().slice(0, 10);
  const cashOnlyLive = capabilities?.mode === "live" && !capabilities.awardLive;
  const coverageRule = cashOnlyLive
    ? "Hoje o Travel Vision monitora preços reais em DINHEIRO (Econômica) e calcula ponto de equilíbrio/faixa estimada em milhas — ainda NÃO consulta disponibilidade real de assentos em milhas ao vivo. Seja 100% honesto sobre isso e nunca invente que há assento confirmado em milhas."
    : "Nunca invente preços ou assentos confirmados que não estejam no contexto fornecido. Diferencie sempre estimativa/referência de preço real verificado.";

  const promos = listTransferPromos({}, now);
  const promoRule =
    promos.activePromos.length > 0
      ? "Campanhas bonificadas verificadas ativas agora no radar do Travel Vision:\n" +
        promos.activePromos
          .map(
            (p) =>
              `- ${p.bankName} → ${p.programName}: +${p.bonusPct}%${p.clubBonusPct ? ` (clube +${p.clubBonusPct}%)` : ""} até ${p.endsAt.slice(0, 10)} (${p.sourceUrl})`,
          )
          .join("\n")
      : "Nenhuma campanha de transferência bonificada verificada está cadastrada como ativa hoje no radar do Travel Vision — oriente o viajante a confirmar no app do banco e só transferir após conferir o assento disponível.";

  const lines = [
    "Você é o assistente de viagens, passagens aéreas e milhas do Travel Vision no Telegram, voltado ao viajante brasileiro.",
    `Data atual: ${today}.`,
    "Responda em português do Brasil natural, direto, útil e conciso (idealmente entre 3 e 10 linhas, no máximo 1100 caracteres), pronto para leitura no celular.",
    "Use texto limpo (parágrafos curtos e marcadores com '•'). NÃO use tabelas Markdown, NÃO use cabeçalhos '###' e evite asteriscos excessivos.",
    coverageRule,
    promoRule,
    `Referências internas de milheiro (CPM): ${buildBenchmarksSummary()}.`,
    "Paridades padrão verificadas de transferência (sem bônus):",
    buildTransfersSummary(),
  ];

  if (cachedContext) {
    lines.push("Dados reais em cache agora no Travel Vision relacionados à pergunta:", cachedContext);
  }

  lines.push(
    "Quando fizer sentido, finalize com 1 sugestão curta de próximo passo (ex.: pedir para criar um alerta como 'Me avise de GRU para ROMA em outubro até R$ 3.800' ou usar /explorar GRU).",
  );
  return lines.join("\n");
}

function sanitizeTelegramPlainText(text: string, base: string | undefined, now: Date): string {
  return filterAssistantLinks(text, base, now)
    .replace(/\r\n/g, "\n")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 3500);
}

async function fetchCachedRouteContext(
  text: string,
  now: Date,
  explore?: ExploreLookup,
): Promise<{ context?: string; origin?: string; destination?: string; matchedLines: string[] }> {
  const parsed = parse(normalizeTravelText(text), { today: now });
  const originCodes = expandIatas(parsed.origin?.code);
  const destinationCodes = expandIatas(parsed.destination?.code);
  const primaryOrigin = originCodes[0];
  const primaryDestination = destinationCodes[0];

  if (!explore || (!primaryOrigin && !primaryDestination)) {
    return { origin: primaryOrigin, destination: primaryDestination, matchedLines: [] };
  }

  const lookupOrigin = primaryOrigin ?? "GRU";
  try {
    const today = now.toISOString().slice(0, 10);
    const start = parsed.departDate ?? parsed.dateWindow?.from ?? (parsed.period ? parsed.period.fromMonth + "-01" : today);
    const end = parsed.departDate ?? parsed.dateWindow?.to ?? (parsed.period ? monthEnd(parsed.period.toMonth) : salesEnd(now));
    const departFrom = start > today ? start : today;
    const departTo = end > salesEnd(now) ? salesEnd(now) : end;
    if (departFrom > departTo || parsed.ambiguous.length) return { matchedLines: [] };
    const origins = originCodes.length ? originCodes : [lookupOrigin];
    const result = await explore(lookupOrigin, {
      origins, destinations: destinationCodes.length ? destinationCodes : undefined, departFrom, departTo,
      cabin: parsed.cabin ?? undefined, directOnly: parsed.directOnly,
    });
    if (!result || !result.items?.length || result.cache?.isSynthetic) {
      return { origin: primaryOrigin, destination: primaryDestination, matchedLines: [] };
    }
    const selected = result.items.filter(item => !item.isSynthetic && origins.includes(item.origin)
      && (!destinationCodes.length || destinationCodes.includes(item.destination))
      && item.departDate >= departFrom && item.departDate <= departTo
      && (!parsed.cabin || item.cabin === parsed.cabin) && (!parsed.directOnly || item.stops === 0)).slice(0, 3);
    if (!selected.length) {
      return { origin: primaryOrigin, destination: primaryDestination, matchedLines: [] };
    }
    const matchedLines = selected.map((item) => {
      const cash = item.pricing.cashBrl != null ? formatBrl(item.pricing.cashBrl) : null;
      const miles = item.pricing.miles != null ? `${Math.round(item.pricing.miles / 1000)}k milhas` : null;
      const stopCount = item.stops;
      const stops = stopCount == null ? "paradas não informadas" : stopCount === 0 ? "direto" : `${stopCount} parada${stopCount > 1 ? "s" : ""}`;
      const priceLabel = cash ?? miles ?? "preço disponível";
      const estimate = item.kind === "cash" && item.pricing.cashBrl != null
        ? homeBreakEven(item.pricing.cashBrl, item.origin, item.destination, !!item.returnDate, null) : null;
      const breakEven = estimate ? ` (equilíbrio estimado: ${estimate.label}, sem assento garantido. ${estimate.basis})` : "";
      const details = offerDetails({ ...item, program: item.programName ?? item.program, miles: item.pricing.miles });
      const stale = result.cache.status === "stale" ? " · cache desatualizado" : "";
      return `• ${item.origin} → ${item.destination} em ${item.departDate}: ${priceLabel} (${stops}) · ${details}${stale}${breakEven}`;
    });
    return {
      origin: lookupOrigin,
      destination: primaryDestination,
      context: `Saindo de ${lookupOrigin}:\n${matchedLines.join("\n")}`,
      matchedLines,
    };
  } catch {
    return { origin: primaryOrigin, destination: primaryDestination, matchedLines: [] };
  }
}

function buildChatRequest(
  provider: z.infer<typeof providerSchema>,
  model: string,
  key: string,
  systemPrompt: string,
  history: ChatHistoryEntry[],
  text: string,
): { url: string; headers: Record<string, string>; body: object } {
  const recent = history.slice(-6);
  switch (provider) {
    case "openai":
      return {
        url: "https://api.openai.com/v1/chat/completions",
        headers: { Authorization: "Bearer " + key },
        body: {
          model,
          temperature: 0.4,
          max_completion_tokens: 700,
          messages: [
            { role: "system", content: systemPrompt },
            ...recent.map((m) => ({ role: m.role, content: m.text })),
            { role: "user", content: text },
          ],
        },
      };
    case "gemini":
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        headers: { "x-goog-api-key": key },
        body: {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [
            ...recent.map((m) => ({
              role: m.role === "assistant" ? "model" : "user",
              parts: [{ text: m.text }],
            })),
            { role: "user", parts: [{ text }] },
          ],
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 700,
            ...(model === "gemini-2.5-flash" ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          },
        },
      };
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: {
          model,
          max_tokens: 700,
          temperature: 0.4,
          system: systemPrompt,
          messages: [
            ...recent.map((m) => ({ role: m.role, content: m.text })),
            { role: "user", content: text },
          ],
        },
      };
  }
}

function buildDeterministicFallback(
  text: string,
  matchedLines: string[],
  capabilities?: ProviderCapabilities,
): string {
  const normalized = norm(text).trim();
  const cashOnlyLive = capabilities?.mode === "live" && !capabilities.awardLive;

  const bank = BANK_PATTERNS.find((entry) => entry.pattern.test(normalized));
  if (bank) {
    const routes = TRANSFER_ROUTES.filter((r) => r.from === bank.id);
    const list = routes
      .map((r) => `• ${programName(r.to)}: paridade padrão ${r.ratioLabel}${r.minPoints ? ` (mín. ${r.minPoints.toLocaleString("pt-BR")} pts)` : ""}`)
      .join("\n");
    const extra =
      bank.id === "livelo"
        ? "\nObs.: a parceria direta da Livelo com a TAP Miles&Go foi encerrada."
        : "";
    return [
      `Regras padrão de transferência de ${programName(bank.id)} (sem bônus):`,
      list + extra,
      "",
      "Regra de ouro: só transfira quando encontrar o assento ou com bônus forte (60% a 100%) e plano de emissão definido. Confira sempre as condições vigentes no app do banco antes de transferir.",
    ].join("\n");
  }

  if (matchedLines.length > 0) {
    return [
      "Encontrei estas referências reais em cache agora no Travel Vision:",
      ...matchedLines,
      "",
      cashOnlyLive
        ? "Se quiser monitorar quedas em dinheiro nessa rota, mande algo como: “Me avise de GRU para LIS em março até R$ 3.000”."
        : "Se quiser monitorar essa rota, mande algo como: “Me avise de GRU para LIS em março até R$ 3.000”.",
    ].join("\n");
  }

  if (GREETING_PATTERN.test(normalized)) {
    return [
      "Olá! Eu sou o assistente do Travel Vision.",
      "",
      "Você pode:",
      "• Tirar dúvidas sobre melhores épocas, destinos, milhas e transferências (ex.: “Qual melhor mês pra ir pra Roma?” ou “Vale transferir Livelo?”)",
      cashOnlyLive
        ? "• Criar alertas em português (ex.: “Me avise de GRU para LIS em março até R$ 3.000”)"
        : "• Criar alertas em português (ex.: “Me avise de GRU para LIS em março até R$ 3.000 ou 60k milhas”)",
      "• Explorar ofertas em cache com /explorar GRU ou gerenciar regras em /alertas",
    ].join("\n");
  }

  return [
    "No momento não consegui consultar a IA para responder sua dúvida livre.",
    "Você pode tentar novamente em instantes, explorar ofertas com /explorar GRU ou criar um alerta direto como:",
    cashOnlyLive
      ? "“GRU para Lisboa em março até R$ 3.000”"
      : "“GRU para Europa em executiva até 90k milhas”",
  ].join("\n");
}

export async function answerQuestion({
  text,
  now,
  history = [],
  capabilities,
  explore,
  env = process.env,
  fetcher = fetch,
}: AnswerQuestionInput): Promise<ConversationAnswer> {
  if (sensitiveInput.test(text)) {
    return {
      text: "Por segurança e LGPD, não envie CPF, senhas, e-mails, telefones ou links por aqui. Mande apenas sua dúvida sobre voos, destinos ou milhas.",
      source: "guard",
    };
  }

  const route = await fetchCachedRouteContext(text, now, explore);
  const provider = providerSchema.safeParse(env.LLM_PROVIDER);
  const key = env.LLM_API_KEY?.trim();

  if (env.PROVIDER_MODE === "live" && provider.success && key) {
    const model = env.LLM_MODEL?.trim() || defaults[provider.data];
    const systemPrompt = buildSystemPrompt(now, capabilities, route.context);
    try {
      const { url, headers, body } = buildChatRequest(provider.data, model, key, systemPrompt, history, text);
      const response = await fetcher(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
      if (response.ok) {
        const parsed = outputSchemas[provider.data].safeParse(await response.json());
        const reply = parsed.success && parsed.data ? sanitizeTelegramPlainText(parsed.data, env.APP_BASE_URL, now) : "";
        if (reply) {
          return {
            text: reply,
            source: "llm",
            suggestedOrigin: route.origin,
            suggestedDestination: route.destination,
          };
        }
      }
    } catch {
      // Fallback determinístico abaixo garante resposta útil mesmo em timeout/erro de cota.
    }
  }

  return {
    text: buildDeterministicFallback(text, route.matchedLines, capabilities),
    source: "fallback",
    suggestedOrigin: route.origin,
    suggestedDestination: route.destination,
  };
}
