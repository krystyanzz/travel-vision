import {
  CommunityReportRejected,
  CommunityReportsUnavailable,
  COMMUNITY_DISCLAIMER_PT_BR,
  getCommunityReportsStore,
  hashRateLimitClient,
  IDEMPOTENCY_KEY_PATTERN,
  listCommunityAggregates,
  resolveCommunitySecret,
  submitCommunityReport,
} from "@/core/awards/community";
import type { ErrorResponse } from "@/core/contracts";
import {
  buildCommunityReportCreateSchema,
  communityReportsQuerySchema,
  type CommunityReportCreateResponse,
  type CommunityReportsListResponse,
} from "@/core/contracts/communityReports";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2_048;

function failure(code: ErrorResponse["error"]["code"], message: string, status: number, headers?: HeadersInit) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status, headers });
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

export async function POST(request: Request) {
  const now = new Date();
  const ip = clientIpFromRequest(request);
  const rl = await checkRateLimitAsync(`awards-v2-reports-post:${hashRateLimitClient(ip)}`, {
    maxRequests: 10,
    windowMs: 10 * 60_000,
    nowMs: now.getTime(),
  });
  if (!rl.allowed) {
    return failure("RATE_LIMITED", "Muitos relatos em sequência. Tente novamente em alguns minutos.", 429, {
      "Retry-After": String(rl.retryAfterSec),
    });
  }

  const idempotencyHeader = request.headers.get("idempotency-key")?.trim();
  if (idempotencyHeader !== undefined && idempotencyHeader !== "" && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyHeader)) {
    return failure("VALIDATION_ERROR", "Cabeçalho Idempotency-Key inválido (8 a 128 caracteres seguros).", 400);
  }

  const rawText = await request.text().catch(() => "");
  if (!rawText || rawText.length > MAX_BODY_BYTES) {
    return failure("VALIDATION_ERROR", "Corpo da requisição ausente ou grande demais.", 400);
  }
  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return failure("VALIDATION_ERROR", "Corpo da requisição deve ser JSON válido.", 400);
  }

  const parsed = buildCommunityReportCreateSchema(() => now).safeParse(body);
  if (!parsed.success) {
    return failure(
      "VALIDATION_ERROR",
      "Relato inválido. Envie apenas rota (IATA), data, cabine, programa, milhas e campos opcionais permitidos — sem texto livre ou dados pessoais.",
      400,
    );
  }

  try {
    const store = getCommunityReportsStore();
    const secret = resolveCommunitySecret();
    const result = await submitCommunityReport(parsed.data, {
      store,
      secret,
      now,
      clientFingerprint: ip,
      ...(idempotencyHeader ? { idempotencyKey: idempotencyHeader } : {}),
    });
    const payload: CommunityReportCreateResponse = {
      version: "v2",
      report: result.report,
      receiptToken: result.receiptToken,
      deduplicated: result.deduplicated,
      replayed: result.replayed,
    };
    return Response.json(payload, {
      status: result.replayed ? 200 : 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof CommunityReportRejected) {
      return failure("VALIDATION_ERROR", error.message, 422);
    }
    if (error instanceof CommunityReportsUnavailable) {
      return failure("PROVIDER_ERROR", error.message, 503);
    }
    if (isUniqueViolation(error)) {
      return failure("VALIDATION_ERROR", "Idempotency-Key já utilizada para outro relato.", 422);
    }
    console.error("Falha ao registrar relato em /api/v2/awards/reports.");
    return failure("INTERNAL_ERROR", "Não foi possível registrar o relato.", 500);
  }
}

export async function GET(request: Request) {
  const now = new Date();
  const rl = await checkRateLimitAsync(`awards-v2-reports-get:${hashRateLimitClient(clientIpFromRequest(request))}`, {
    maxRequests: 60,
    windowMs: 60_000,
    nowMs: now.getTime(),
  });
  if (!rl.allowed) {
    return failure("RATE_LIMITED", "Muitas consultas em sequência. Tente novamente em instantes.", 429, {
      "Retry-After": String(rl.retryAfterSec),
    });
  }

  const raw = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = communityReportsQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return failure(
      "VALIDATION_ERROR",
      "Informe origin e destination (códigos IATA de 3 letras diferentes), e opcionalmente cabin e departDate válidos.",
      400,
    );
  }

  try {
    const store = getCommunityReportsStore();
    const { activeReportCount, items } = await listCommunityAggregates(parsed.data, { store, now });
    const payload: CommunityReportsListResponse = {
      version: "v2",
      query: {
        origin: parsed.data.origin,
        destination: parsed.data.destination,
        cabin: parsed.data.cabin ?? null,
        departDate: parsed.data.departDate ?? null,
      },
      activeReportCount,
      items,
      disclaimerPtBr: COMMUNITY_DISCLAIMER_PT_BR,
      generatedAt: now.toISOString(),
    };
    return Response.json(payload, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof CommunityReportsUnavailable) {
      return failure("PROVIDER_ERROR", error.message, 503);
    }
    console.error("Falha ao consultar /api/v2/awards/reports.");
    return failure("INTERNAL_ERROR", "Não foi possível consultar os relatos da comunidade.", 500);
  }
}
