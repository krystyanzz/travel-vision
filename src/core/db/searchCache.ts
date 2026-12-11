import { Pool } from "pg";
import type { FlexQuery } from "../flex/engine";
import type { FlightQuery } from "../search/flights";

export type SearchCacheNamespace = "voos" | "calendario" | "ferias" | "serpapi_explore";

export interface CachedSearchEntry<T = unknown> {
  payload: T;
  observedAt: string;
  expiresAt: string;
  sourceId: string;
}

export interface SearchCacheWrite<T = unknown> {
  cacheKey: string;
  namespace: SearchCacheNamespace;
  originIata: string;
  destinationIata?: string | null;
  payload: T;
  sourceId: string;
  ttlSeconds: number;
  observedAt?: Date;
}

export interface SearchCacheStats {
  activeEntries: number;
  totalHits: number;
}

export interface SharedSearchCache {
  get<T>(cacheKey: string, now?: Date): Promise<CachedSearchEntry<T> | null>;
  set<T>(entry: SearchCacheWrite<T>, now?: Date): Promise<void>;
  tryAcquireRefreshLock(lockKey: string, lockSeconds: number, now?: Date): Promise<boolean>;
  finishRefreshLock(lockKey: string, status: "ok" | "error", cooldownSeconds: number, now?: Date): Promise<void>;
  stats(now?: Date): Promise<SearchCacheStats>;
  pruneExpired(now?: Date): Promise<{ cacheDeleted: number; locksDeleted: number }>;
}

const code = (value: string) => value.trim().toUpperCase().slice(0, 3);

export function voosCacheKey(q: Pick<FlightQuery, "origin" | "destination" | "departDate" | "returnDate" | "cabin">): string {
  return `voos:${code(q.origin)}-${code(q.destination)}:${q.departDate}:${q.returnDate ?? ""}:${q.cabin}`;
}

export function calendarioCacheKey(origin: string, destination: string, months: readonly string[]): string {
  const sorted = [...new Set(months)].sort().join(",");
  return `cal:${code(origin)}-${code(destination)}:${sorted}`;
}

export function feriasCacheKey(
  q: Pick<FlexQuery, "origin" | "destination" | "fromMonth" | "toMonth" | "minDays" | "maxDays" | "directOnly" | "maxPrice" | "weekdays">,
): string {
  const maxPrice = q.maxPrice != null && Number.isFinite(q.maxPrice) ? String(q.maxPrice) : "";
  const weekdays = q.weekdays?.length ? [...new Set(q.weekdays)].sort((a, b) => a - b).join(",") : "";
  return `flex:${code(q.origin)}-${code(q.destination)}:${q.fromMonth}..${q.toMonth}:${q.minDays}-${q.maxDays}:${q.directOnly ? "direct" : "any"}:max=${maxPrice}:wd=${weekdays}`;
}

interface MemoryCacheRecord {
  namespace: SearchCacheNamespace;
  originIata: string;
  destinationIata: string | null;
  payload: unknown;
  sourceId: string;
  observedAt: string;
  expiresAtMs: number;
  hitCount: number;
}

interface MemoryLockRecord {
  lockedUntilMs: number;
  lastRefreshedAtMs: number;
  lastStatus: "running" | "ok" | "error";
}

export class MemorySharedSearchCache implements SharedSearchCache {
  private readonly entries = new Map<string, MemoryCacheRecord>();
  private readonly locks = new Map<string, MemoryLockRecord>();

  async get<T>(cacheKey: string, now = new Date()): Promise<CachedSearchEntry<T> | null> {
    const rec = this.entries.get(cacheKey);
    if (!rec || rec.expiresAtMs <= now.getTime()) return null;
    rec.hitCount += 1;
    return {
      payload: structuredClone(rec.payload) as T,
      observedAt: rec.observedAt,
      expiresAt: new Date(rec.expiresAtMs).toISOString(),
      sourceId: rec.sourceId,
    };
  }

  async set<T>(entry: SearchCacheWrite<T>, now = new Date()): Promise<void> {
    const ttlMs = Math.max(1, entry.ttlSeconds) * 1000;
    this.entries.set(entry.cacheKey, {
      namespace: entry.namespace,
      originIata: code(entry.originIata),
      destinationIata: entry.destinationIata ? code(entry.destinationIata) : null,
      payload: structuredClone(entry.payload),
      sourceId: entry.sourceId,
      observedAt: (entry.observedAt ?? now).toISOString(),
      expiresAtMs: now.getTime() + ttlMs,
      hitCount: 0,
    });
    if (this.entries.size > 1000) {
      const cutoff = now.getTime();
      for (const [k, v] of this.entries) {
        if (v.expiresAtMs <= cutoff) this.entries.delete(k);
      }
    }
  }

  async tryAcquireRefreshLock(lockKey: string, lockSeconds: number, now = new Date()): Promise<boolean> {
    const t = now.getTime();
    const existing = this.locks.get(lockKey);
    if (existing && existing.lockedUntilMs > t) return false;
    this.locks.set(lockKey, {
      lockedUntilMs: t + Math.max(5, lockSeconds) * 1000,
      lastRefreshedAtMs: t,
      lastStatus: "running",
    });
    return true;
  }

  async finishRefreshLock(lockKey: string, status: "ok" | "error", cooldownSeconds: number, now = new Date()): Promise<void> {
    const t = now.getTime();
    const effectiveCooldown = status === "ok" ? Math.max(1, cooldownSeconds) : Math.min(60, Math.max(5, cooldownSeconds));
    this.locks.set(lockKey, {
      lockedUntilMs: t + effectiveCooldown * 1000,
      lastRefreshedAtMs: t,
      lastStatus: status,
    });
  }

  async stats(now = new Date()): Promise<SearchCacheStats> {
    const t = now.getTime();
    let activeEntries = 0;
    let totalHits = 0;
    for (const rec of this.entries.values()) {
      if (rec.expiresAtMs > t) {
        activeEntries += 1;
        totalHits += rec.hitCount;
      }
    }
    return { activeEntries, totalHits };
  }

  async pruneExpired(now = new Date()): Promise<{ cacheDeleted: number; locksDeleted: number }> {
    const cutoff = now.getTime() - 24 * 3600_000;
    let cacheDeleted = 0;
    let locksDeleted = 0;
    for (const [k, v] of this.entries) {
      if (v.expiresAtMs <= cutoff) {
        this.entries.delete(k);
        cacheDeleted += 1;
      }
    }
    for (const [k, v] of this.locks) {
      if (v.lockedUntilMs <= cutoff) {
        this.locks.delete(k);
        locksDeleted += 1;
      }
    }
    return { cacheDeleted, locksDeleted };
  }
}

const isMissingTable = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "42P01";

export class PostgresSharedSearchCache implements SharedSearchCache {
  private readonly fallback = new MemorySharedSearchCache();
  private warnedMissingTable = false;

  /**
   * `strictLocks`: falhas de PostgreSQL em `tryAcquireRefreshLock`/`finishRefreshLock` são relançadas em vez de cair
   * no lock em memória (usado por jobs `--once`, em que um lock em memória não protege nada entre execuções).
   */
  constructor(private readonly pool: Pool, private readonly keyPrefix = "", private readonly options: { strictLocks?: boolean } = {}) {}

  private scope(key: string): string {
    return this.keyPrefix ? `${this.keyPrefix}:${key}` : key;
  }

  private handleMissing(error: unknown): boolean {
    if (!isMissingTable(error)) return false;
    if (!this.warnedMissingTable) {
      this.warnedMissingTable = true;
      console.warn("Tabelas da migration 0005 ausentes; usando cache em memória temporariamente.");
    }
    return true;
  }

  async get<T>(cacheKey: string, now = new Date()): Promise<CachedSearchEntry<T> | null> {
    const scopedKey = this.scope(cacheKey);
    try {
      const { rows } = await this.pool.query<{
        payload: T;
        observed_at: Date;
        expires_at: Date;
        source_id: string;
      }>(
        `UPDATE shared_search_cache
         SET hit_count = hit_count + 1
         WHERE cache_key = $1 AND expires_at > $2::timestamptz
         RETURNING payload, observed_at, expires_at, source_id`,
        [scopedKey, now],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        payload: row.payload,
        observedAt: row.observed_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        sourceId: row.source_id,
      };
    } catch (error) {
      if (this.handleMissing(error)) return this.fallback.get<T>(scopedKey, now);
      return null;
    }
  }

  async set<T>(entry: SearchCacheWrite<T>, now = new Date()): Promise<void> {
    const scopedKey = this.scope(entry.cacheKey);
    const expiresAt = new Date(now.getTime() + Math.max(1, entry.ttlSeconds) * 1000);
    const observedAt = entry.observedAt ?? now;
    try {
      await this.pool.query(
        `INSERT INTO shared_search_cache (
           cache_key, namespace, origin_iata, destination_iata, payload, source_id, observed_at, expires_at, hit_count, updated_at
         ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz, $8::timestamptz, 0, $9::timestamptz)
         ON CONFLICT (cache_key) DO UPDATE SET
           payload = excluded.payload,
           source_id = excluded.source_id,
           observed_at = excluded.observed_at,
           expires_at = excluded.expires_at,
           hit_count = 0,
           updated_at = excluded.updated_at`,
        [
          scopedKey,
          entry.namespace,
          code(entry.originIata),
          entry.destinationIata ? code(entry.destinationIata) : null,
          JSON.stringify(entry.payload),
          entry.sourceId,
          observedAt,
          expiresAt,
          now,
        ],
      );
    } catch (error) {
      if (this.handleMissing(error)) {
        await this.fallback.set({ ...entry, cacheKey: scopedKey }, now);
      }
    }
  }

  async tryAcquireRefreshLock(lockKey: string, lockSeconds: number, now = new Date()): Promise<boolean> {
    const scopedKey = this.scope(lockKey);
    const lockedUntil = new Date(now.getTime() + Math.max(5, lockSeconds) * 1000);
    try {
      const { rowCount } = await this.pool.query(
        `INSERT INTO shared_refresh_locks (lock_key, locked_until, last_refreshed_at, last_status)
         VALUES ($1, $2::timestamptz, $3::timestamptz, 'running')
         ON CONFLICT (lock_key) DO UPDATE SET
           locked_until = excluded.locked_until,
           last_refreshed_at = excluded.last_refreshed_at,
           last_status = 'running'
         WHERE shared_refresh_locks.locked_until <= $3::timestamptz
         RETURNING lock_key`,
        [scopedKey, lockedUntil, now],
      );
      return Boolean(rowCount);
    } catch (error) {
      if (this.options.strictLocks) throw error;
      if (this.handleMissing(error)) return this.fallback.tryAcquireRefreshLock(scopedKey, lockSeconds, now);
      return this.fallback.tryAcquireRefreshLock(scopedKey, lockSeconds, now);
    }
  }

  async finishRefreshLock(lockKey: string, status: "ok" | "error", cooldownSeconds: number, now = new Date()): Promise<void> {
    const scopedKey = this.scope(lockKey);
    const effectiveCooldown = status === "ok" ? Math.max(1, cooldownSeconds) : Math.min(60, Math.max(5, cooldownSeconds));
    const lockedUntil = new Date(now.getTime() + effectiveCooldown * 1000);
    try {
      await this.pool.query(
        `INSERT INTO shared_refresh_locks (lock_key, locked_until, last_refreshed_at, last_status)
         VALUES ($1, $2::timestamptz, $3::timestamptz, $4)
         ON CONFLICT (lock_key) DO UPDATE SET
           locked_until = excluded.locked_until,
           last_refreshed_at = excluded.last_refreshed_at,
           last_status = excluded.last_status`,
        [scopedKey, lockedUntil, now, status],
      );
    } catch (error) {
      if (this.options.strictLocks) throw error;
      if (this.handleMissing(error)) {
        await this.fallback.finishRefreshLock(scopedKey, status, cooldownSeconds, now);
      }
    }
  }

  async stats(now = new Date()): Promise<SearchCacheStats> {
    try {
      const { rows } = await this.pool.query<{ active_entries: number; total_hits: string }>(
        `SELECT count(*)::integer AS active_entries, COALESCE(sum(hit_count), 0)::text AS total_hits
         FROM shared_search_cache WHERE expires_at > $1::timestamptz`,
        [now],
      );
      const row = rows[0];
      return {
        activeEntries: row?.active_entries ?? 0,
        totalHits: Number(row?.total_hits ?? 0),
      };
    } catch (error) {
      if (this.handleMissing(error)) return this.fallback.stats(now);
      return { activeEntries: 0, totalHits: 0 };
    }
  }

  async pruneExpired(now = new Date()): Promise<{ cacheDeleted: number; locksDeleted: number }> {
    const cutoff = new Date(now.getTime() - 24 * 3600_000);
    try {
      const cacheRes = await this.pool.query(
        `DELETE FROM shared_search_cache WHERE expires_at <= $1::timestamptz`,
        [cutoff],
      );
      const locksRes = await this.pool.query(
        `DELETE FROM shared_refresh_locks WHERE locked_until <= $1::timestamptz`,
        [cutoff],
      );
      return {
        cacheDeleted: cacheRes.rowCount ?? 0,
        locksDeleted: locksRes.rowCount ?? 0,
      };
    } catch (error) {
      if (this.handleMissing(error)) return this.fallback.pruneExpired(now);
      return { cacheDeleted: 0, locksDeleted: 0 };
    }
  }
}

const cacheGlobal = globalThis as typeof globalThis & {
  travelVisionSharedCache?: { cache: SharedSearchCache; pool?: Pool; dbUrl: string | undefined };
};

export function getSharedAuxPool(env: NodeJS.ProcessEnv = process.env): Pool | null {
  const dbUrl = env.DATABASE_URL?.trim() || undefined;
  if (!dbUrl) return null;
  getSharedSearchCache(env);
  return cacheGlobal.travelVisionSharedCache?.pool ?? null;
}

/**
 * Lock persistente estrito em `shared_refresh_locks` (mesmo pool e prefixo do cache compartilhado), sem fallback
 * em memória: falha de PostgreSQL vira exceção para o chamador pular o trabalho. `null` sem `DATABASE_URL`.
 */
export function getStrictRefreshLock(env: NodeJS.ProcessEnv = process.env): Pick<SharedSearchCache, "tryAcquireRefreshLock" | "finishRefreshLock"> | null {
  const pool = getSharedAuxPool(env);
  return pool ? new PostgresSharedSearchCache(pool, sharedKeyPrefix(env), { strictLocks: true }) : null;
}

/** Encerra o pool auxiliar somente se ele já foi aberto neste processo (nunca abre um pool só para fechá-lo). */
export async function closeSharedAuxPool(): Promise<void> {
  const existing = cacheGlobal.travelVisionSharedCache;
  if (!existing?.pool) return;
  cacheGlobal.travelVisionSharedCache = undefined;
  await existing.pool.end();
}

const sharedKeyPrefix = (env: NodeJS.ProcessEnv) => (env.PROVIDER_MODE === "live" ? "live" : "mock");

export function getSharedSearchCache(env: NodeJS.ProcessEnv = process.env): SharedSearchCache {
  const dbUrl = env.DATABASE_URL?.trim() || undefined;
  const existing = cacheGlobal.travelVisionSharedCache;
  if (existing && existing.dbUrl === dbUrl) return existing.cache;

  if (existing?.pool) void existing.pool.end().catch(() => {});

  if (!dbUrl) {
    const cache = new MemorySharedSearchCache();
    cacheGlobal.travelVisionSharedCache = { cache, dbUrl: undefined };
    return cache;
  }

  const pool = new Pool({
    connectionString: dbUrl,
    max: 4,
    connectionTimeoutMillis: 3000,
    statement_timeout: 3000,
  });
  pool.on("error", () => console.error("Conexão ociosa encerrada no pool shared_search_cache."));
  const cache = new PostgresSharedSearchCache(pool, sharedKeyPrefix(env));
  cacheGlobal.travelVisionSharedCache = { cache, pool, dbUrl };
  return cache;
}
