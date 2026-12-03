export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

const buckets = new Map<string, number[]>();

/** Extrai identificador de cliente (IP) para rate limit de rotas públicas de coleta/checkout. */
export function clientIpFromRequest(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  return "anonymous";
}

/** Janela deslizante simples por chave (ex.: rota + IP) para impedir abuso em rotas caras. */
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

export function resetRateLimitsForTest() {
  buckets.clear();
}
