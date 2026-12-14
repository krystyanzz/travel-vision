import { NextResponse } from "next/server";
import { enhanceParsedWithLlmFallback } from "@/core/assistant/llmFallback";
import { z } from "zod";
import { parse } from "@/core/assistant/parse";
import { buildReply } from "@/core/assistant/reply";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";
import { defaultStore } from "@/core/robots/store";

// Assistente de viagem: parser determinístico em PT-BR com fallback opcional de LLM Structured Output
// (desligado por padrão, R$ 0/mês) + leitura direta dos snapshots reais no Neon PostgreSQL.
//   { text, previous?, home? } → entende a frase e responde
//   { parsed }                 → responde de novo o mesmo pedido (depois de uma coleta em segundo plano)

const iata = z.string().regex(/^[A-Z]{3}$/);
const place = z.object({ code: iata, label: z.string().min(1).max(160) });
const month = z.string().regex(/^\d{4}-(0[1-9]|1[012])$/);
const days = z.int().min(1).max(365);
const parsedRequest = z.object({
  intent: z.enum(["buscar", "ferias", "explorar", "parceiros", "simulador", "ajuda"]).nullable(),
  origin: place.nullable(), originFromHome: z.boolean(), destination: place.nullable(),
  departDate: z.iso.date().nullable(), returnDate: z.iso.date().nullable(),
  dateWindow: z.object({ from: z.iso.date(), to: z.iso.date() }).refine(w =>
    w.from <= w.to && Date.parse(w.to) - Date.parse(w.from) <= 366 * 86_400_000).nullable(),
  period: z.object({ fromMonth: month, toMonth: month }).refine(w =>
    w.fromMonth <= w.toMonth && Date.parse(w.toMonth + "-01") - Date.parse(w.fromMonth + "-01") <= 366 * 86_400_000).nullable(),
  duration: z.object({ min: days, max: days }).refine(d => d.min <= d.max).nullable(),
  tripType: z.enum(["ida", "ida_e_volta"]).nullable(), directOnly: z.boolean(),
  maxPrice: z.number().nonnegative().nullable(),
  cabin: z.enum(["economy", "premium_economy", "business", "first"]).nullable(),
  program: z.string().max(80).nullable(), prefersMiles: z.boolean(), followUp: z.boolean(),
  missing: z.array(z.enum(["destino", "origem", "data", "periodo"])).max(4),
  ambiguous: z.array(z.object({ field: z.enum(["origem", "destino"]), text: z.string().max(300),
    options: z.array(place).min(1).max(100) })).max(10),
  assumed: z.array(z.string().max(300)).max(30),
});
const requestSchema = z.union([
  z.strictObject({ text: z.string().trim().min(1).max(300), home: iata.nullish(), previous: parsedRequest.nullish() }),
  z.strictObject({ parsed: parsedRequest.refine(p => {
    if (!p.origin || !p.intent || p.missing.length || p.ambiguous.length) return false;
    if (p.intent === "explorar") return true;
    if (!p.destination || p.origin.code === p.destination.code) return false;
    if (p.intent === "ferias") return !!p.duration && !!(p.dateWindow || p.period);
    return p.intent === "buscar" && !!(p.departDate || p.dateWindow)
      && (!p.returnDate || (!!p.departDate && p.returnDate >= p.departDate));
  }) }),
]);

export async function POST(req: Request) {
  const rl = await checkRateLimitAsync(`assistente:${clientIpFromRequest(req)}`, { maxRequests: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Muitas perguntas seguidas. Aguarde alguns segundos e tente novamente." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const result = requestSchema.safeParse(await req.json().catch(() => null));
  if (!result.success) return NextResponse.json({ error: "Pedido inválido. Confira a viagem e tente novamente." }, { status: 400 });
  const body = result.data;
  const store = defaultStore();
  if ("parsed" in body) return NextResponse.json(await buildReply(store, body.parsed));

  const { text, home } = body;
  const ctx = { today: new Date(), home, previous: body.previous ?? null };
  const deterministic = parse(text, ctx);
  const parsed = await enhanceParsedWithLlmFallback(text, deterministic, ctx);
  return NextResponse.json(await buildReply(store, parsed, { rawText: text, canRefresh: true }));
}

export const dynamic = "force-dynamic";
