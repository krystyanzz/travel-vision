import { SALES_HORIZON_DAYS } from "@/core/search/query";
import { z } from "zod";
import { place } from "../airportsDb";
import { PT_LABELS } from "./lexicon";
import type { Missing, ParseContext, Parsed, PlaceRef } from "./parse";

const llmExtractSchema = z.object({
  intent: z.enum(["buscar", "ferias", "explorar", "parceiros", "simulador"]).nullable().optional(),
  originCode: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  destinationCode: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  departDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  returnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fromMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable().optional(),
  toMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullable().optional(),
  minDays: z.number().int().min(1).max(60).nullable().optional(),
  maxDays: z.number().int().min(1).max(60).nullable().optional(),
  cabin: z.enum(["economy", "premium_economy", "business", "first"]).nullable().optional(),
  directOnly: z.boolean().nullable().optional(),
  prefersMiles: z.boolean().nullable().optional(),
  maxPriceBrl: z.number().positive().max(200_000).nullable().optional(),
});

type LlmExtract = z.infer<typeof llmExtractSchema>;

export interface LlmFallbackOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function toPlaceRef(code: string | null | undefined): PlaceRef | null {
  if (!code) return null;
  const normalized = code.trim().toUpperCase();
  const p = place(normalized);
  if (!p) return null;
  return { code: p.code, label: `${PT_LABELS[p.code] ?? p.city} (${p.code})` };
}

function isValidCivilDate(iso: string): boolean {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function monthLastDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * Aciona o fallback de LLM apenas quando o parser determinístico não resolveu o pedido
 * com confiança (frase coloquial, região/praia indireta, ambiguidade ou destino ausente).
 */
export function shouldAttemptLlmFallback(text: string, parsed: Parsed): boolean {
  if (text.trim().length < 8) return false;
  if (parsed.intent === null) return true;
  if (parsed.ambiguous.length > 0) return true;
  if (parsed.intent === "ajuda") return true;
  if ((parsed.intent === "buscar" || parsed.intent === "ferias") && !parsed.destination) return true;
  return false;
}

function buildSystemPrompt(todayIso: string, homeCode: string | null): string {
  return [
    "Você é um extrator estrito de parâmetros de viagem em português do Brasil para o Travel Vision.",
    `Hoje é ${todayIso}. Aeroporto padrão do usuário: ${homeCode ?? "não informado"}.`,
    "Responda APENAS um objeto JSON válido (sem markdown) com os campos:",
    "intent ('buscar'|'ferias'|'explorar'|'parceiros'|'simulador'|null), originCode (IATA 3 letras ou null),",
    "destinationCode (IATA 3 letras ou null), departDate ('YYYY-MM-DD'|null), returnDate ('YYYY-MM-DD'|null),",
    "fromMonth ('YYYY-MM'|null), toMonth ('YYYY-MM'|null), minDays (int|null), maxDays (int|null),",
    "cabin ('economy'|'premium_economy'|'business'|'first'|null), directOnly (bool|null),",
    "prefersMiles (bool|null), maxPriceBrl (number|null).",
    "Regras: NUNCA invente preços ou códigos IATA inexistentes; nunca devolva datas anteriores a hoje.",
    "Se o usuário citar região genérica como 'praia no nordeste', escolha o hub mais representativo (ex.: REC) apenas se houver intenção clara de viagem; se pedir 'para onde ir barato', use intent='explorar' e destinationCode=null.",
  ].join(" ");
}

function extractJsonText(raw: string): string | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

async function callProvider(
  provider: string,
  apiKey: string,
  model: string,
  text: string,
  todayIso: string,
  homeCode: string | null,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<LlmExtract | null> {
  const system = buildSystemPrompt(todayIso, homeCode);
  const signal = AbortSignal.timeout(timeoutMs);

  let content: string | undefined;
  if (provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    content = json.candidates?.[0]?.content?.parts?.[0]?.text;
  } else if (provider === "openai") {
    const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: text },
        ],
      }),
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    content = json.choices?.[0]?.message?.content;
  } else if (provider === "anthropic") {
    const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 300,
        temperature: 0,
        system,
        messages: [{ role: "user", content: text }],
      }),
      signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { content?: { type?: string; text?: string }[] };
    content = json.content?.find(part => part.type === "text")?.text;
  } else {
    return null;
  }

  if (!content) return null;
  const jsonSlice = extractJsonText(content);
  if (!jsonSlice) return null;
  const parsedJson = JSON.parse(jsonSlice) as unknown;
  const validated = llmExtractSchema.safeParse(parsedJson);
  return validated.success ? validated.data : null;
}

function defaultModel(provider: string): string {
  if (provider === "gemini") return "gemini-flash-lite-latest";
  if (provider === "openai") return "gpt-4o-mini";
  if (provider === "anthropic") return "claude-haiku-5-5";
  return "";
}

function maxHorizonDate(todayIso: string): string {
  const dt = new Date(`${todayIso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + SALES_HORIZON_DAYS);
  return dt.toISOString().slice(0, 10);
}

function mergeExtractIntoParsed(base: Parsed, ext: LlmExtract, todayIso: string, homeCode: string | null): Parsed {
  const maxDateIso = maxHorizonDate(todayIso);
  const maxMonth = maxDateIso.slice(0, 7);
  const assumed = [...base.assumed];

  const origAmbig = base.ambiguous.find((a) => a.field === "origem");
  const destAmbig = base.ambiguous.find((a) => a.field === "destino");
  const remainingAmbiguous = [...base.ambiguous];

  const validExtOrigin = toPlaceRef(ext.originCode);
  const homePlace = toPlaceRef(homeCode);

  let origin = base.origin;
  let originFromHome = base.originFromHome;
  if (origAmbig) {
    const matched = ext.originCode ? origAmbig.options.find((opt) => opt.code === ext.originCode) : undefined;
    if (matched) {
      origin = matched;
      originFromHome = false;
      const idx = remainingAmbiguous.indexOf(origAmbig);
      if (idx >= 0) remainingAmbiguous.splice(idx, 1);
    }
  } else if (!origin) {
    const candidateOrigin = validExtOrigin && validExtOrigin.code !== base.destination?.code ? validExtOrigin : null;
    if (candidateOrigin) {
      origin = candidateOrigin;
      originFromHome = false;
    } else if (homePlace) {
      origin = homePlace;
      originFromHome = true;
    }
  }

  let destination = base.destination;
  const validExtDest = toPlaceRef(ext.destinationCode);
  if (destAmbig) {
    const matched = ext.destinationCode ? destAmbig.options.find((opt) => opt.code === ext.destinationCode) : undefined;
    if (matched && (!origin || matched.code !== origin.code)) {
      destination = matched;
      const idx = remainingAmbiguous.indexOf(destAmbig);
      if (idx >= 0) remainingAmbiguous.splice(idx, 1);
    }
  } else if (!destination && validExtDest && (!origin || validExtDest.code !== origin.code)) {
    destination = validExtDest;
    assumed.push(`destino sugerido: ${validExtDest.label}`);
  }

  const departDate =
    base.departDate ??
    (ext.departDate && isValidCivilDate(ext.departDate) && ext.departDate >= todayIso && ext.departDate <= maxDateIso
      ? ext.departDate
      : null);
  const returnDate =
    base.returnDate ??
    (ext.returnDate &&
    isValidCivilDate(ext.returnDate) &&
    departDate &&
    ext.returnDate >= departDate &&
    ext.returnDate <= maxDateIso
      ? ext.returnDate
      : null);

  const todayMonth = todayIso.slice(0, 7);
  const validFromMonth = ext.fromMonth && ext.fromMonth >= todayMonth && ext.fromMonth <= maxMonth ? ext.fromMonth : null;
  const validToMonth =
    ext.toMonth && validFromMonth && ext.toMonth >= validFromMonth && ext.toMonth <= maxMonth
      ? ext.toMonth
      : validFromMonth;
  const period = base.period ?? (validFromMonth && validToMonth ? { fromMonth: validFromMonth, toMonth: validToMonth } : null);

  const duration =
    base.duration ??
    (ext.minDays != null || ext.maxDays != null
      ? {
          min: Math.min(ext.minDays ?? ext.maxDays ?? 7, ext.maxDays ?? ext.minDays ?? 7),
          max: Math.max(ext.minDays ?? ext.maxDays ?? 7, ext.maxDays ?? ext.minDays ?? 7),
        }
      : null);

  let intent =
    base.intent && base.intent !== "ajuda" && !(base.intent === "buscar" && !base.destination && ext.intent)
      ? base.intent
      : (ext.intent ?? base.intent);
  if (!intent && destination) intent = duration ? "ferias" : "buscar";

  const dateWindow =
    base.dateWindow ??
    (!departDate && period
      ? {
          from: `${period.fromMonth}-01` < todayIso ? todayIso : `${period.fromMonth}-01`,
          to: monthLastDay(period.toMonth),
        }
      : null);

  let effectiveDuration = duration;
  if (intent === "ferias" && !effectiveDuration) {
    effectiveDuration = { min: 14, max: 21 };
    if (!assumed.includes("de 14 a 21 dias")) assumed.push("de 14 a 21 dias");
  }

  const tripType = returnDate ? "ida_e_volta" : base.tripType;

  const missing: Missing[] = [];
  if (intent === "buscar" || intent === "ferias") {
    if (!origin) missing.push("origem");
    if (!destination) missing.push("destino");
  } else if (intent === "parceiros") {
    if (!base.program) {
      if (!origin) missing.push("origem");
      if (!destination) missing.push("destino");
    }
  } else if (intent === "explorar") {
    if (!origin) missing.push("origem");
  }
  if (intent === "buscar" && !departDate && !dateWindow) missing.push("data");
  if (intent === "ferias" && !period && !dateWindow) missing.push("periodo");

  return {
    ...base,
    intent,
    origin,
    originFromHome,
    destination,
    departDate,
    returnDate,
    dateWindow,
    period,
    duration: effectiveDuration,
    tripType,
    cabin: base.cabin ?? ext.cabin ?? null,
    directOnly: base.directOnly || Boolean(ext.directOnly),
    prefersMiles: base.prefersMiles || Boolean(ext.prefersMiles),
    maxPrice: base.maxPrice ?? ext.maxPriceBrl ?? null,
    ambiguous: remainingAmbiguous,
    assumed,
    missing,
  };
}

/**
 * Enriquece opcionalmente o resultado do parser determinístico com LLM Structured Output
 * quando configurado via env (`LLM_PROVIDER` + `LLM_API_KEY`). Sempre cai de volta para o
 * resultado determinístico em caso de erro, timeout ou desligamento (R$ 0/mês por padrão).
 */
export async function enhanceParsedWithLlmFallback(
  text: string,
  parsed: Parsed,
  ctx: ParseContext,
  options: LlmFallbackOptions = {},
): Promise<Parsed> {
  if (!shouldAttemptLlmFallback(text, parsed)) return parsed;
  const env = options.env ?? process.env;
  const provider = env.LLM_PROVIDER?.trim().toLowerCase();
  const apiKey = env.LLM_API_KEY?.trim();
  if (!provider || provider === "disabled" || !apiKey) return parsed;

  const model = env.LLM_MODEL?.trim() || defaultModel(provider);
  if (!model) return parsed;

  const todayIso = ctx.today.toISOString().slice(0, 10);
  try {
    const extracted = await callProvider(
      provider,
      apiKey,
      model,
      text.slice(0, 300),
      todayIso,
      ctx.home ?? null,
      options.fetchImpl ?? fetch,
      options.timeoutMs ?? 2500,
    );
    if (!extracted) return parsed;
    return mergeExtractIntoParsed(parsed, extracted, todayIso, ctx.home ?? null);
  } catch {
    return parsed;
  }
}
