import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";

export type ApiPlan = "free" | "pro" | "partner";

export interface ApiClientRecord {
  id: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  plan: ApiPlan;
  rpmLimit: number;
  dailyLimit: number;
  allowSynthetic: boolean;
  isActive: boolean;
}

export interface ApiClientInsert {
  name: string;
  keyPrefix: string;
  keyHash: string;
  plan: ApiPlan;
  rpmLimit: number;
  dailyLimit: number;
  allowSynthetic: boolean;
  isActive: boolean;
}

export interface ApiClientStore {
  findByHash(keyHash: string): Promise<ApiClientRecord | null>;
  consumeDaily(clientId: string, usageDate: string, dailyLimit: number, now: Date): Promise<{ allowed: boolean; count: number }>;
  insert(input: ApiClientInsert): Promise<ApiClientRecord>;
}

export type ApiAuthResult =
  | {
      ok: true;
      client: ApiClientRecord;
      quota: {
        dailyLimit: number;
        usedDaily: number;
        remainingDaily: number;
        rpmLimit: number;
        resetAt: string;
      };
    }
  | {
      ok: false;
      status: 401 | 429;
      code: "UNAUTHORIZED" | "RATE_LIMITED" | "QUOTA_EXCEEDED";
      message: string;
      retryAfterSec?: number;
    };

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex");
}

export function generateApiKey(prefix = "tv_live_"): { rawKey: string; keyPrefix: string; keyHash: string } {
  const token = randomBytes(24).toString("base64url");
  const rawKey = `${prefix}${token}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, Math.min(16, rawKey.length)),
    keyHash: hashApiKey(rawKey),
  };
}

export function extractBearerOrApiKey(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  const bearer = /^Bearer\s+(.+)$/i.exec(trimmed);
  const token = (bearer ? bearer[1] : trimmed).trim();
  return token.length >= 16 && token.length <= 256 ? token : null;
}

function safeHashMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

const rpmBuckets = new Map<string, { window: number; count: number }>();

function checkRpm(clientId: string, rpmLimit: number, now: Date): { allowed: boolean; retryAfterSec: number } {
  const window = Math.floor(now.getTime() / 60_000);
  const current = rpmBuckets.get(clientId);
  if (!current || current.window !== window) {
    if (rpmBuckets.size > 10_000) rpmBuckets.clear();
    rpmBuckets.set(clientId, { window, count: 1 });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (current.count >= rpmLimit) {
    const nextWindowMs = (window + 1) * 60_000;
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((nextWindowMs - now.getTime()) / 1000)) };
  }
  current.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function secondsUntilUtcMidnight(now: Date): { retryAfterSec: number; resetAt: string } {
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  return {
    retryAfterSec: Math.max(1, Math.ceil((nextMidnight - now.getTime()) / 1000)),
    resetAt: new Date(nextMidnight).toISOString(),
  };
}

export async function authenticateApiKey(
  rawHeader: string | null,
  store: ApiClientStore,
  now = new Date(),
): Promise<ApiAuthResult> {
  const rawKey = extractBearerOrApiKey(rawHeader);
  if (!rawKey) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Informe uma chave de API válida em Authorization: Bearer <chave> ou X-API-Key.",
    };
  }
  const digest = hashApiKey(rawKey);
  const client = await store.findByHash(digest);
  if (!client || !client.isActive || !safeHashMatch(client.keyHash, digest)) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Chave de API inválida ou revogada.",
    };
  }

  const rpm = checkRpm(client.keyHash, client.rpmLimit, now);
  if (!rpm.allowed) {
    return {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      message: "Limite de requisições por minuto excedido.",
      retryAfterSec: rpm.retryAfterSec,
    };
  }

  const usageDate = now.toISOString().slice(0, 10);
  const { retryAfterSec, resetAt } = secondsUntilUtcMidnight(now);
  const daily = await store.consumeDaily(client.id, usageDate, client.dailyLimit, now);
  if (!daily.allowed) {
    return {
      ok: false,
      status: 429,
      code: "QUOTA_EXCEEDED",
      message: "Cota diária da chave de API atingida.",
      retryAfterSec,
    };
  }

  return {
    ok: true,
    client,
    quota: {
      dailyLimit: client.dailyLimit,
      usedDaily: daily.count,
      remainingDaily: Math.max(0, client.dailyLimit - daily.count),
      rpmLimit: client.rpmLimit,
      resetAt,
    },
  };
}

export function createMemoryApiClientStore(): ApiClientStore {
  let seq = 1;
  const byHash = new Map<string, ApiClientRecord>();
  const usage = new Map<string, number>();

  return {
    async findByHash(keyHash) {
      return byHash.get(keyHash) ?? null;
    },
    async consumeDaily(clientId, usageDate, dailyLimit) {
      const k = `${clientId}:${usageDate}`;
      const current = usage.get(k) ?? 0;
      if (current >= dailyLimit) return { allowed: false, count: current };
      const next = current + 1;
      usage.set(k, next);
      return { allowed: true, count: next };
    },
    async insert(input) {
      const record: ApiClientRecord = { ...input, id: String(seq++) };
      byHash.set(record.keyHash, record);
      return record;
    },
  };
}

export function createPostgresApiClientStore(pool: Pool): ApiClientStore {
  return {
    async findByHash(keyHash) {
      const { rows } = await pool.query<{
        id: string;
        name: string;
        key_prefix: string;
        key_hash: string;
        plan: ApiPlan;
        rpm_limit: number;
        daily_limit: number;
        allow_synthetic: boolean;
        is_active: boolean;
      }>(
        `SELECT id::text, name, key_prefix, key_hash, plan, rpm_limit, daily_limit, allow_synthetic, is_active
           FROM api_clients
          WHERE key_hash = $1
          LIMIT 1`,
        [keyHash],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        keyPrefix: row.key_prefix,
        keyHash: row.key_hash,
        plan: row.plan,
        rpmLimit: row.rpm_limit,
        dailyLimit: row.daily_limit,
        allowSynthetic: row.allow_synthetic,
        isActive: row.is_active,
      };
    },

    async consumeDaily(clientId, usageDate, dailyLimit, now) {
      const { rows } = await pool.query<{ requests_count: number }>(
        `INSERT INTO api_client_usage (client_id, usage_date, requests_count)
         VALUES ($1::bigint, $2::date, 1)
         ON CONFLICT (client_id, usage_date) DO UPDATE
           SET requests_count = api_client_usage.requests_count + 1
          WHERE api_client_usage.requests_count < $3
         RETURNING requests_count`,
        [clientId, usageDate, dailyLimit],
      );
      if (!rows[0]) {
        return { allowed: false, count: dailyLimit };
      }
      await pool.query("UPDATE api_clients SET last_used_at = $2 WHERE id = $1::bigint", [clientId, now]);
      return { allowed: true, count: rows[0].requests_count };
    },

    async insert(input) {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO api_clients (name, key_prefix, key_hash, plan, rpm_limit, daily_limit, allow_synthetic, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id::text`,
        [
          input.name,
          input.keyPrefix,
          input.keyHash,
          input.plan,
          input.rpmLimit,
          input.dailyLimit,
          input.allowSynthetic,
          input.isActive,
        ],
      );
      return { ...input, id: rows[0].id };
    },
  };
}

/** Fallback em memória a partir de AWARDS_API_KEYS (chaves separadas por vírgula) quando não há Postgres. */
export function createCompositeApiClientStore(primary: ApiClientStore | null, envKeysRaw?: string): ApiClientStore {
  const envStore = createMemoryApiClientStore();
  const envHashes = new Set<string>();
  if (envKeysRaw) {
    for (const raw of envKeysRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
      const keyHash = /^[a-f0-9]{64}$/i.test(raw) ? raw.toLowerCase() : hashApiKey(raw);
      envHashes.add(keyHash);
      void envStore.insert({
        name: "Env Key",
        keyPrefix: raw.slice(0, 12),
        keyHash,
        plan: "partner",
        rpmLimit: 120,
        dailyLimit: 10_000,
        allowSynthetic: false,
        isActive: true,
      });
    }
  }

  return {
    async findByHash(keyHash) {
      if (primary) {
        try {
          const found = await primary.findByHash(keyHash);
          if (found) return found;
        } catch {
          // If api_clients table isn't migrated yet, still allow env-configured keys.
        }
      }
      if (envHashes.has(keyHash)) return envStore.findByHash(keyHash);
      return null;
    },
    async consumeDaily(clientId, usageDate, dailyLimit, now) {
      if (primary && !clientId.startsWith("env:")) {
        try {
          return await primary.consumeDaily(clientId, usageDate, dailyLimit, now);
        } catch {
          // Fallback to env usage tracker if needed
        }
      }
      return envStore.consumeDaily(clientId, usageDate, dailyLimit, now);
    },
    async insert(input) {
      if (primary) return primary.insert(input);
      return envStore.insert(input);
    },
  };
}
