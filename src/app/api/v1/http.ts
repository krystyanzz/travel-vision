import { NextResponse } from "next/server";
import { Pool } from "pg";
import {
  authenticateApiKey,
  createCompositeApiClientStore,
  createPostgresApiClientStore,
  type ApiClientStore,
} from "@/core/api-v1/auth";
import { MonitoringUnavailable } from "@/core/db/runtime";

type V1AuthGlobal = typeof globalThis & {
  travelVisionV1AuthPool?: { url: string; pool: Pool };
  travelVisionV1AuthStore?: { cacheKey: string; store: ApiClientStore };
};

const g = globalThis as V1AuthGlobal;

function getAuthStore(): ApiClientStore {
  const url = process.env.DATABASE_URL?.trim() ?? "";
  const staticKeys = process.env.AWARDS_API_KEYS ?? "";
  const cacheKey = `${url}|${staticKeys}`;
  if (g.travelVisionV1AuthStore?.cacheKey === cacheKey) {
    return g.travelVisionV1AuthStore.store;
  }
  let pgStore: ApiClientStore | null = null;
  if (url) {
    if (!g.travelVisionV1AuthPool || g.travelVisionV1AuthPool.url !== url) {
      g.travelVisionV1AuthPool?.pool.end().catch(() => {});
      g.travelVisionV1AuthPool = {
        url,
        pool: new Pool({
          connectionString: url,
          max: Math.max(2, Number(process.env.PG_API_POOL_MAX ?? 5)),
          idleTimeoutMillis: 15_000,
          connectionTimeoutMillis: 5_000,
        }),
      };
    }
    pgStore = createPostgresApiClientStore(g.travelVisionV1AuthPool.pool);
  }
  const store = createCompositeApiClientStore(pgStore, staticKeys || undefined);
  g.travelVisionV1AuthStore = { cacheKey, store };
  return store;
}

export async function authorizeV1Request(request: Request) {
  const header = request.headers.get("authorization") ?? request.headers.get("x-api-key");
  const auth = await authenticateApiKey(header, getAuthStore(), new Date());
  if (!auth.ok) {
    const headers: Record<string, string> = { "Cache-Control": "no-store" };
    if (auth.retryAfterSec) headers["Retry-After"] = String(auth.retryAfterSec);
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          error: {
            code: auth.code,
            message: auth.message,
            ...(auth.retryAfterSec ? { retryAfterSec: auth.retryAfterSec } : {}),
          },
        },
        { status: auth.status, headers },
      ),
    };
  }
  return {
    ok: true as const,
    client: auth.client,
    headers: {
      "Cache-Control": "no-store",
      "X-RateLimit-Limit-Daily": String(auth.quota.dailyLimit),
      "X-RateLimit-Remaining-Daily": String(auth.quota.remainingDaily),
      "X-RateLimit-Reset": auth.quota.resetAt,
    },
  };
}

export function v1QueryObject(url: string): Record<string, string> {
  return Object.fromEntries(new URL(url).searchParams.entries());
}

export function v1ValidationError(details: unknown) {
  return NextResponse.json(
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Parâmetros inválidos para a API v1.",
        details,
      },
    },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

export function v1ErrorResponse(error: unknown) {
  if (error instanceof MonitoringUnavailable) {
    return NextResponse.json(
      { error: { code: "PROVIDER_ERROR", message: error.message } },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Erro interno ao consultar o motor de milhas." } },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}
