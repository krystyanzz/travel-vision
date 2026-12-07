import type { Pool } from "pg";
import { getSharedAuxPool } from "../db/searchCache";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

export interface RateLimitStore {
  increment(bucketKey: string, windowStart: Date, expiresAt: Date): Promise<number>;
}

const buckets = new Map<string, number[]>();

/** Extrai identificador de cliente (IP) para rate limit de rotas públicas de coleta/checkout. */
export function clientIpFromRequest(req: Request): string {
  const vercelFwd = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelFwd) return vercelFwd.slice(0, 64);
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 64);
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((s) => s.trim()).filter(Boolean);
    const last = parts.at(-1);
    if (last) return last.slice(0, 64);
  }
  return "anonymous";
}

/** Janela deslizante simples em memória por chave (ex.: rota + IP), usada em dev/testes e como fallback. */
export function checkRateLimit(
  key: string,
  opts: { maxRequests: number; windowMs: number; nowMs?: number },
): RateLimitResult {
  const now = opts.nowMs ?? Date.now();
  const cutoff = now - opts.windowMs;
  const hits = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

  if (hits.length >= opts.maxRequests) {
    const oldest = hits[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + opts.windowMs - now) / 1000));
    buckets.set(key, hits);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  hits.push(now);
  buckets.set(key, hits);
  // Limpeza leve para evitar crescimento indefinido em processos longos
  if (buckets.size > 2000) {
    for (const [k, list] of buckets) {
      if (!list.some((ts) => ts > cutoff)) buckets.delete(k);
    }
  }
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, opts.maxRequests - hits.length) };
}

class PostgresRateLimitStore implements RateLimitStore {
  constructor(private readonly pool: Pool) {}

  async increment(bucketKey: string, windowStart: Date, expiresAt: Date): Promise<number> {
    const { rows } = await this.pool.query<{ hits: number }>(
      `INSERT INTO api_rate_limits (bucket_key, window_start, hits, expires_at)
       VALUES ($1, $2::timestamptz, 1, $3::timestamptz)
       ON CONFLICT (bucket_key, window_start) DO UPDATE SET
         hits = api_rate_limits.hits + 1
       RETURNING hits`,
      [bucketKey, windowStart, expiresAt],
    );
    return rows[0]?.hits ?? 1;
  }
}

/**
 * Rate limit persistente distribuído no Neon PostgreSQL (`api_rate_limits`) para funcionar
 * consistentemente entre múltiplas instâncias serverless da Vercel, com fallback automático
 * para memória em dev/testes ou se a migration 0005 ainda não foi aplicada.
 */
export async function checkRateLimitAsync(
  key: string,
  opts: { maxRequests: number; windowMs: number; nowMs?: number; store?: RateLimitStore },
): Promise<RateLimitResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const windowMs = Math.max(1000, opts.windowMs);
  const store =
    opts.store ??
    (() => {
      const pool = getSharedAuxPool();
      return pool ? new PostgresRateLimitStore(pool) : null;
    })();

  if (!store) return checkRateLimit(key, { ...opts, nowMs });

  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const expiresAtMs = windowStartMs + windowMs;
  try {
    const hits = await store.increment(key, new Date(windowStartMs), new Date(expiresAtMs));
    if (hits > opts.maxRequests) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((expiresAtMs - nowMs) / 1000)),
        remaining: 0,
      };
    }
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, opts.maxRequests - hits),
    };
  } catch {
    return checkRateLimit(key, { ...opts, nowMs });
  }
}

export function resetRateLimitsForTest() {
  buckets.clear();
}
