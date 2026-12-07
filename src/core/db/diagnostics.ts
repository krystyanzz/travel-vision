import { Pool } from "pg";
import type { MonitoringRepository } from "./repository";
import { monitoringRuntime } from "./runtime";
import { getSharedAuxPool, getSharedSearchCache, type SearchCacheStats, type SharedSearchCache } from "./searchCache";

const workerDiagGlobal = globalThis as typeof globalThis & {
  travelVisionDiagWorkerPool?: { url: string; pool: Pool };
};

function getDiagnosticsWorkerPool(env: Record<string, string | undefined>): Pool | null {
  const url = env.DATABASE_WORKER_URL?.trim();
  if (!url) return null;
  const existing = workerDiagGlobal.travelVisionDiagWorkerPool;
  if (existing && existing.url === url) return existing.pool;
  if (existing) void existing.pool.end().catch(() => {});
  const pool = new Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 3000,
    statement_timeout: 3000,
  });
  pool.on("error", () => console.error("Conexão ociosa encerrada no pool diagnóstico worker."));
  workerDiagGlobal.travelVisionDiagWorkerPool = { url, pool };
  return pool;
}

export interface ProviderQuotaDiagnostic {
  providerId: string;
  day: string;
  callsUsed: number;
  blockedUntil: string | null;
}

export interface BackendDiagnostics {
  database: "postgresql" | "memory";
  mode: "live" | "mock";
  routes: {
    totalActive: number;
    fresh: number;
    stale: number;
    neverFetched: number;
    maxAgeSec: number | null;
    medianAgeSec: number | null;
    unconfiguredAwardRoutes: number;
  };
  snapshots: {
    active: number | null;
    historyRows: number | null;
    routesWithP50Ready: number | null;
  };
  quotas: ProviderQuotaDiagnostic[];
  sharedCache: SearchCacheStats;
  alerts: {
    linkedUsersCount: number | null;
    activeRulesCount: number | null;
    sentLast24h: number | null;
    failedLast24h: number | null;
    queuedPending: number | null;
  };
  telegram: {
    configured: boolean;
    mode: "webhook" | "polling";
    webhookOk: boolean | null;
    pendingUpdateCount: number | null;
    hasLastError: boolean | null;
  };
  generatedAt: string;
}

export interface DiagnosticsOptions {
  env?: Record<string, string | undefined>;
  repo?: MonitoringRepository;
  sharedCache?: SharedSearchCache;
  pool?: Pool | null;
  workerPool?: Pool | null;
  now?: Date;
  checkWebhook?: boolean;
  fetchImpl?: typeof fetch;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

async function probeTelegramWebhook(
  token: string,
  fetchImpl: typeof fetch,
): Promise<{ webhookOk: boolean; pendingUpdateCount: number | null; hasLastError: boolean }> {
  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/getWebhookInfo`, {
      method: "GET",
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { webhookOk: false, pendingUpdateCount: null, hasLastError: true };
    const data = (await res.json()) as {
      ok?: boolean;
      result?: { url?: string; pending_update_count?: number; last_error_message?: string };
    };
    return {
      webhookOk: Boolean(data.ok && data.result?.url),
      pendingUpdateCount: typeof data.result?.pending_update_count === "number" ? data.result.pending_update_count : null,
      hasLastError: Boolean(data.result?.last_error_message),
    };
  } catch {
    return { webhookOk: false, pendingUpdateCount: null, hasLastError: true };
  }
}

/**
 * Coleta métricas operacionais agregadas do back-end (100% livre de segredos e PII).
 */
export async function collectBackendDiagnostics(options: DiagnosticsOptions = {}): Promise<BackendDiagnostics> {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const mode = env.PROVIDER_MODE === "live" ? "live" : "mock";
  const database: "postgresql" | "memory" = env.DATABASE_URL?.trim() ? "postgresql" : "memory";

  let repo = options.repo;
  if (!repo) {
    const runtime = await monitoringRuntime();
    repo = runtime.repo;
  }
  const sharedCache = options.sharedCache ?? getSharedSearchCache(env as NodeJS.ProcessEnv);

  const [routes, sharedCacheStats] = await Promise.all([
    repo.routeStates({}),
    sharedCache.stats(now),
  ]);

  const ages: number[] = [];
  let fresh = 0;
  let stale = 0;
  let neverFetched = 0;
  let unconfiguredAwardRoutes = 0;

  for (const r of routes) {
    if (r.awardProviderId === "award_unconfigured") unconfiguredAwardRoutes += 1;
    if (!r.lastCashFetchedAt) {
      neverFetched += 1;
      continue;
    }
    const ageSec = Math.max(0, Math.floor((now.getTime() - Date.parse(r.lastCashFetchedAt)) / 1000));
    ages.push(ageSec);
    if (r.lastCashStatus !== "PROVIDER_ERROR" && Date.parse(r.nextCashRefreshAt) + 2 * 3600_000 > now.getTime()) {
      fresh += 1;
    } else {
      stale += 1;
    }
  }

  let activeSnapshots: number | null = null;
  let historyRows: number | null = null;
  let routesWithP50Ready: number | null = null;
  let quotas: ProviderQuotaDiagnostic[] = [];
  let linkedUsersCount: number | null = null;
  let activeRulesCount: number | null = null;
  let sentLast24h: number | null = null;
  let failedLast24h: number | null = null;
  let queuedPending: number | null = null;

  const pool = options.pool !== undefined ? options.pool : (options.repo ? null : getSharedAuxPool(env as NodeJS.ProcessEnv));
  if (pool) {
    try {
      const [snapRes, histRes, p50Res, quotaRes] = await Promise.all([
        pool.query<{ count: number }>(`SELECT count(*)::integer AS count FROM fare_snapshots WHERE is_active`),
        pool.query<{ count: number }>(`SELECT count(*)::integer AS count FROM fare_snapshot_history`),
        pool.query<{ count: number }>(
          `SELECT count(*)::integer AS count FROM (
             SELECT route_id FROM fare_snapshot_history
             WHERE observed_at >= $1::timestamptz - interval '90 days' AND is_synthetic = false
             GROUP BY route_id
             HAVING count(DISTINCT (observed_at AT TIME ZONE 'UTC')::date) >= 5
           ) ready`,
          [now],
        ),
        pool.query<{ provider_id: string; day: string; calls: number; blocked_until: string }>(
          `SELECT provider_id, day::text AS day, calls, blocked_until::text AS blocked_until
           FROM monitoring_provider_budget ORDER BY provider_id`,
        ),
      ]);
      activeSnapshots = snapRes.rows[0]?.count ?? 0;
      historyRows = histRes.rows[0]?.count ?? 0;
      routesWithP50Ready = p50Res.rows[0]?.count ?? 0;
      quotas = quotaRes.rows.map(row => {
        const blockedMs = Number(row.blocked_until);
        return {
          providerId: row.provider_id,
          day: row.day,
          callsUsed: row.calls,
          blockedUntil: Number.isFinite(blockedMs) && blockedMs > now.getTime() ? new Date(blockedMs).toISOString() : null,
        };
      });
    } catch {
      // Tabelas ou privilégios parciais não derrubam o diagnóstico.
    }

    const alertPool =
      options.workerPool !== undefined
        ? options.workerPool
        : options.pool !== undefined
          ? pool
          : (getDiagnosticsWorkerPool(env) ?? pool);
    if (alertPool) {
      try {
        const rlsCheck = await alertPool.query<{ rls: boolean }>(
          `SELECT row_security_active('public.telegram_links') AS rls`,
        );
        // Só consulta contagens agregadas se o papel tiver BYPASSRLS (row_security_active = false),
        // evitando retornar falsos zeros silenciosos quando FORCE ROW LEVEL SECURITY está ativo.
        if (rlsCheck.rows[0]?.rls === false) {
          const [linksRes, rulesRes, notifRes] = await Promise.all([
            alertPool.query<{ count: number }>(`SELECT count(*)::integer AS count FROM telegram_links WHERE status = 'linked'`),
            alertPool.query<{ count: number }>(`SELECT count(*)::integer AS count FROM alert_rules WHERE is_active`),
            alertPool.query<{ sent_24h: number; failed_24h: number; queued: number }>(
              `SELECT
                 count(*) FILTER (WHERE delivery_status = 'sent' AND sent_at >= $1::timestamptz - interval '24 hours')::integer AS sent_24h,
                 count(*) FILTER (WHERE delivery_status = 'failed' AND created_at >= $1::timestamptz - interval '24 hours')::integer AS failed_24h,
                 count(*) FILTER (WHERE delivery_status = 'queued')::integer AS queued
               FROM sent_notifications`,
              [now],
            ),
          ]);
          linkedUsersCount = linksRes.rows[0]?.count ?? 0;
          activeRulesCount = rulesRes.rows[0]?.count ?? 0;
          sentLast24h = notifRes.rows[0]?.sent_24h ?? 0;
          failedLast24h = notifRes.rows[0]?.failed_24h ?? 0;
          queuedPending = notifRes.rows[0]?.queued ?? 0;
        }
      } catch {
        // Sem permissão ou tabela indisponível: mantém null honestamente.
      }
    }
  }

  const token = env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const telegramConfigured = Boolean(token);
  const telegramMode = env.TELEGRAM_MODE === "polling" ? "polling" : "webhook";
  let webhookOk: boolean | null = null;
  let pendingUpdateCount: number | null = null;
  let hasLastError: boolean | null = null;

  if (options.checkWebhook && telegramConfigured) {
    const probe = await probeTelegramWebhook(token, options.fetchImpl ?? fetch);
    webhookOk = probe.webhookOk;
    pendingUpdateCount = probe.pendingUpdateCount;
    hasLastError = probe.hasLastError;
  }

  return {
    database,
    mode,
    routes: {
      totalActive: routes.length,
      fresh,
      stale,
      neverFetched,
      maxAgeSec: ages.length ? Math.max(...ages) : null,
      medianAgeSec: median(ages),
      unconfiguredAwardRoutes,
    },
    snapshots: {
      active: activeSnapshots,
      historyRows,
      routesWithP50Ready,
    },
    quotas,
    sharedCache: sharedCacheStats,
    alerts: {
      linkedUsersCount,
      activeRulesCount,
      sentLast24h,
      failedLast24h,
      queuedPending,
    },
    telegram: {
      configured: telegramConfigured,
      mode: telegramMode,
      webhookOk,
      pendingUpdateCount,
      hasLastError,
    },
    generatedAt: now.toISOString(),
  };
}
