import { NextResponse } from "next/server";
import { enhanceParsedWithLlmFallback } from "@/core/assistant/llmFallback";
import { parse, type Parsed } from "@/core/assistant/parse";
import { buildReply } from "@/core/assistant/reply";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";
import { defaultStore } from "@/core/robots/store";

// Assistente de viagem: parser determinístico em PT-BR com fallback opcional de LLM Structured Output
// (desligado por padrão, R$ 0/mês) + leitura direta dos snapshots reais no Neon PostgreSQL.
//   { text, previous?, home? } → entende a frase e responde
//   { parsed }                 → responde de novo o mesmo pedido (depois de uma coleta em segundo plano)

const IATA = /^[A-Z]{3}$/;

export async function POST(req: Request) {
  const rl = await checkRateLimitAsync(`assistente:${clientIpFromRequest(req)}`, { maxRequests: 20, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Muitas perguntas seguidas. Aguarde alguns segundos e tente novamente." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }
  const body = (await req.json().catch(() => null)) as { text?: string; previous?: Parsed | null; home?: string | null; parsed?: Parsed } | null;
  if (!body) return NextResponse.json({ error: "Pedido inválido" }, { status: 400 });
  const store = defaultStore();

  if (body.parsed) return NextResponse.json(await buildReply(store, body.parsed));

  const text = (body.text ?? "").slice(0, 300).trim();
  if (!text) return NextResponse.json({ error: "Escreva o que você procura." }, { status: 400 });
  const home = body.home && IATA.test(body.home) ? body.home : null;
  const ctx = { today: new Date(), home, previous: body.previous ?? null };
  const deterministic = parse(text, ctx);
  const parsed = await enhanceParsedWithLlmFallback(text, deterministic, ctx);
  return NextResponse.json(await buildReply(store, parsed, { rawText: text, canRefresh: true }));
}

export const dynamic = "force-dynamic";
