import { Pool, type PoolClient } from "pg";
import { alertRuleSchema, MAX_ACTIVE_ALERTS, withinAlertRouteLimit, type AlertPatch, type AlertRuleDTO, type Cabin, type ExploreQuery, type FareKind,
  type HistoryStats, type NormalizedCashFare, type NormalizedFare, type ParsedAlertDraft,
  type ProviderStatus, type ScoringResult } from "../contracts";
import { buildDedupeKey, notificationDecision, notificationScope } from "../alerts/dedupe";
import { DAY_MS } from "../cpm/engine";
import { AlertLimitExceeded, MAX_NOTIFICATION_ATTEMPTS, NOTIFICATION_LEASE_MS, alertRoutes, compareIds, expandProgramFilter, InactiveTelegramLink, selectFx, type AlertActivation, type DailyCashQuery, type DailyCashRow, type EnsureRoutesOptions, type FxObservation, type HistoryFilter, type HistorySample, type MonitoringRepository,
  type NotificationCandidate, type NotificationDelivery, type NotificationRecord, type PruneOptions, type PruneSummary, type RefreshCommit, type RouteClaim, type RouteFilters,
  type RouteInput, type RouteState, type SnapshotQuery, type SnapshotRecord, type SnapshotWrite, type TelegramLink,
  type TelegramLinkInput } from "./repository";
import { isPreferredOffer } from "./fingerprint";
import { requireWorkerUrl, verifyWorkerRole } from "./workerRole";
import type { ProviderBudget } from "../providers/base";

const iso = (date: Date) => date.toISOString();
const civil = (date: Date) => iso(date).slice(0, 10);
const timestamp = (date: Date | null) => date?.toISOString() ?? null;
const number = (value: string | number | null) => value === null ? null : Number(value);
type Queryable = Pick<PoolClient, "query">;

async function transaction<T>(pool: Pool, worker: boolean, action: (client: PoolClient) => Promise<T>, owner?: string): Promise<T> {
  if (worker) await verifyWorkerRole(pool);
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true)",
      worker ? ["30s", "3s"] : ["5s", "2s"]);
    if (owner) await client.query("SELECT set_config('app.current_owner_id', $1, true)", [owner]);
    const outcome = await action(client);
    await client.query("COMMIT");
    return outcome;
  } catch (error) {
    try { await client.query("ROLLBACK"); }
    catch { broken = true; }
    throw error;
  } finally {
    client.release(broken);
  }
}

interface RouteRow {
  id: string; origin_iata: string; destination_iata: string; cabin: Cabin; region_tag: string | null;
  priority_score: number; active_alerts_count: number; lock_token: string; depart_from: string | null;
  depart_to: string | null; next_cash_date: string | null; next_award_date: string | null;
  next_cash_refresh_at: Date; next_award_refresh_at: Date;
  last_cash_status: ProviderStatus | null; last_award_status: ProviderStatus | null;
  last_cash_fetched_at: Date | null; last_award_fetched_at: Date | null;
  cash_provider_id: string | null; award_provider_id: string | null;
  consecutive_failures: number; cash_failures: number; award_failures: number;
}
const dateColumns = (table: string) => `
  ${table}.*, ${table}.depart_from::text AS depart_from, ${table}.depart_to::text AS depart_to,
  ${table}.next_cash_date::text AS next_cash_date, ${table}.next_award_date::text AS next_award_date`;

function route(row: RouteRow): RouteState {
  return { id: row.id, origin: row.origin_iata, destination: row.destination_iata, cabin: row.cabin,
    region: row.region_tag ?? undefined, departFrom: row.depart_from ?? undefined, departTo: row.depart_to ?? undefined,
    priority: row.priority_score, activeAlerts: row.active_alerts_count, nextCashRefreshAt: iso(row.next_cash_refresh_at),
    nextAwardRefreshAt: iso(row.next_award_refresh_at), nextCashDate: row.next_cash_date, nextAwardDate: row.next_award_date,
    lastCashStatus: row.last_cash_status, lastAwardStatus: row.last_award_status, lastCashFetchedAt: timestamp(row.last_cash_fetched_at),
    lastAwardFetchedAt: timestamp(row.last_award_fetched_at), cashProviderId: row.cash_provider_id,
    awardProviderId: row.award_provider_id, consecutiveFailures: row.consecutive_failures,
    cashFailures: row.cash_failures, awardFailures: row.award_failures };
}

class SqlFilters {
  readonly params: unknown[] = [];
  readonly clauses: string[] = [];
  parameter(value: unknown) { return "$" + this.params.push(value); }
  add<T>(value: T | undefined, clause: (parameter: string) => string) {
    if (value !== undefined) this.clauses.push(clause(this.parameter(value)));
  }
  routes(filters: RouteFilters, prefix: string) {
    this.add(filters.origins, p => prefix + "origin_iata = ANY(" + p + "::text[])");
    this.add(filters.destinations, p => prefix + "destination_iata = ANY(" + p + "::text[])");
    this.add(filters.cabin, p => prefix + "cabin = " + p);
    this.add(filters.region, p => "r.region_tag = " + p);
  }
  where() { return this.clauses.join(" AND "); }
}

async function ensureRoutes(db: Queryable, inputs: RouteInput[], now: Date, options?: EnsureRoutesOptions): Promise<RouteState[]> {
  const byKey = new Map(inputs.map(input => [[input.origin, input.destination, input.cabin].join("|"), input]));
  if (!byKey.size) return [];
  const { rows } = await db.query<RouteRow>(`
    INSERT INTO routes AS existing (origin_iata, destination_iata, cabin, region_tag,
      next_cash_refresh_at, next_award_refresh_at)
    SELECT origin, destination, cabin, region, $2::timestamptz, COALESCE($3::timestamptz, $2::timestamptz)
    FROM jsonb_to_recordset($1) AS data(origin text, destination text, cabin text, region text)
    ORDER BY origin, destination, cabin
    ON CONFLICT (origin_iata, destination_iata, cabin) DO UPDATE SET
      region_tag = COALESCE(existing.region_tag, excluded.region_tag),
      is_active = true
    RETURNING ${dateColumns("existing")}`, [JSON.stringify([...byKey.values()]), now, options?.deferAwardUntil ?? null]);
  return rows.map(route);
}

/**
 * Marca a rota com o alerta novo **mesmo se ela estiver travada por um worker** (`active_alerts_count + 1` na própria
 * linha): o `finish()` concorrente lê esse valor (ou espera o lock de linha desta transação e o relê) e deixa de
 * estacionar o canal de milhas. Rotas travadas só têm o canal de milhas nunca coletado (`last_award_status IS NULL`)
 * antecipado para `now`; tier, prioridade e dinheiro seguem sendo ajustados apenas em rotas livres.
 */
async function scheduleAlert(db: Queryable, rows: RouteState[], now: Date, mode: ExploreQuery["mode"]) {
  if (!rows.length) return;
  const ids = rows.map(row => row.id).sort(compareIds);
  const free = "(refresh_status = 'idle' OR locked_at <= $2::timestamptz - interval '10 minutes')";
  await db.query(`
    UPDATE routes SET
      active_alerts_count = active_alerts_count + 1,
      tier = CASE WHEN ${free} THEN LEAST(tier, 1) ELSE tier END,
      priority_score = CASE WHEN ${free} THEN GREATEST(priority_score, 650) ELSE priority_score END,
      next_cash_refresh_at = CASE WHEN ${free} AND $3 <> 'award' AND last_cash_status IS DISTINCT FROM 'PROVIDER_ERROR'
        AND last_cash_status IS DISTINCT FROM 'NO_RESULTS'
        AND (last_cash_fetched_at IS NULL OR last_cash_fetched_at <= $2::timestamptz - interval '15 minutes')
        THEN LEAST(next_cash_refresh_at, $2::timestamptz) ELSE next_cash_refresh_at END,
      next_award_refresh_at = CASE WHEN (${free} OR last_award_status IS NULL) AND $3 <> 'cash'
        AND last_award_status IS DISTINCT FROM 'PROVIDER_ERROR' AND last_award_status IS DISTINCT FROM 'NO_RESULTS'
        AND (last_award_fetched_at IS NULL OR last_award_fetched_at <= $2::timestamptz - interval '15 minutes')
        THEN LEAST(next_award_refresh_at, $2::timestamptz) ELSE next_award_refresh_at END
    WHERE id = ANY($1::bigint[])`, [ids, now, mode]);
}

interface SnapshotMeta {
  fare: NormalizedFare; scoring: ScoringResult; comparison?: NormalizedCashFare;
  historyStats?: HistoryStats; minRouteDurationMin?: number;
}
interface SnapshotRow { id: string; route_id: string; offer_fingerprint: string; raw_meta: SnapshotMeta; expires_at: Date }
function snapshot(row: SnapshotRow): SnapshotRecord {
  return { ...row.raw_meta, id: row.id, routeId: row.route_id, fingerprint: row.offer_fingerprint, expiresAt: iso(row.expires_at) };
}

const snapshotFields = [
  ["route_id", "bigint"], ["offer_fingerprint", "text"], ["provider_id", "text"], ["kind", "text"],
  ["origin_iata", "text"], ["destination_iata", "text"], ["depart_date", "date"], ["return_date", "date"],
  ["depart_at", "timestamptz"], ["arrive_at", "timestamptz"], ["cabin", "text"], ["program", "text"],
  ["operating_carriers", "text[]"], ["flight_numbers", "text[]"], ["stops", "smallint"], ["duration_min", "integer"],
  ["cash_amount", "numeric"], ["cash_currency", "text"], ["cash_brl", "numeric"], ["miles", "integer"],
  ["taxes_amount", "numeric"], ["taxes_currency", "text"], ["taxes_brl", "numeric"], ["fx_rate_used", "numeric"], ["fx_quoted_at", "timestamptz"],
  ["cash_reference_brl", "numeric"], ["cpm_achieved_brl", "numeric"], ["verdict", "text"], ["deal_score", "smallint"], ["score_breakdown", "jsonb"],
  ["seats_available", "smallint"], ["availability", "text"], ["is_synthetic", "boolean"], ["seller", "text"], ["deep_link", "text"],
  ["raw_meta", "jsonb"], ["observed_at", "timestamptz"], ["expires_at", "timestamptz"],
] as const;
const snapshotCols = snapshotFields.map(([name]) => name);
function toSnapshotRow({ fare, scoring, comparison, historyStats, minRouteDurationMin, routeId, fingerprint, expiresAt }: SnapshotWrite) {
  const { pricing, cpm, dealScore } = scoring;
  return {
    route_id: routeId, offer_fingerprint: fingerprint, provider_id: fare.providerId, kind: fare.kind,
    origin_iata: fare.origin, destination_iata: fare.destination, depart_date: fare.departDate, return_date: fare.returnDate,
    depart_at: fare.departAt, arrive_at: fare.arriveAt, cabin: fare.cabin, program: fare.kind === "award" ? fare.program : null,
    operating_carriers: fare.operatingCarriers, flight_numbers: fare.flightNumbers, stops: fare.stops, duration_min: fare.durationMin,
    cash_amount: pricing.cashOriginal?.amount, cash_currency: pricing.cashOriginal?.currency, cash_brl: pricing.cashBrl, miles: pricing.miles,
    taxes_amount: pricing.taxesOriginal?.amount, taxes_currency: pricing.taxesOriginal?.currency, taxes_brl: pricing.taxesBrl,
    fx_rate_used: pricing.fxRateUsed, fx_quoted_at: pricing.fxQuotedAt, cash_reference_brl: pricing.cashReferenceBrl,
    cpm_achieved_brl: cpm.achievedBrl, verdict: cpm.verdict, deal_score: dealScore.total, score_breakdown: dealScore.breakdown,
    seats_available: fare.seatsAvailable, availability: fare.availability, is_synthetic: fare.isSynthetic,
    seller: fare.seller, deep_link: fare.deepLink, raw_meta: { fare, scoring, comparison, historyStats, minRouteDurationMin },
    observed_at: fare.observedAt, expires_at: expiresAt,
  };
}

/** Última linha de defesa: `ON CONFLICT DO UPDATE` não pode tocar a mesma linha duas vezes no mesmo comando. */
function uniqueByFingerprint(updates: SnapshotWrite[]): SnapshotWrite[] {
  const byFingerprint = new Map<string, SnapshotWrite>();
  for (const write of updates) {
    const current = byFingerprint.get(write.fingerprint);
    if (!current || isPreferredOffer(write.fare, current.fare)) byFingerprint.set(write.fingerprint, write);
  }
  return byFingerprint.size === updates.length ? updates : [...byFingerprint.values()];
}

async function upsertSnapshots(db: Queryable, incoming: SnapshotWrite[]) {
  const updates = uniqueByFingerprint(incoming);
  if (!updates.length) return [];
  const { rows } = await db.query<SnapshotRow>(`
    WITH incoming AS (
      SELECT * FROM jsonb_to_recordset($1) AS data(${snapshotFields.map(([key, type]) => key + " " + type).join(", ")})
    ), stored AS (
      INSERT INTO fare_snapshots AS existing (${snapshotCols.join(", ")}, is_active)
      SELECT ${snapshotCols.join(", ")}, true FROM incoming ORDER BY offer_fingerprint
      ON CONFLICT (offer_fingerprint) DO UPDATE SET
        ${snapshotCols.filter(name => name !== "offer_fingerprint").map(name => name + " = excluded." + name).join(", ")},
        is_active = true
      WHERE existing.observed_at <= excluded.observed_at
      RETURNING *
    ), history AS (
      INSERT INTO fare_snapshot_history (fare_snapshot_id, route_id, cabin, kind, program, depart_date, cash_brl,
        miles, taxes_brl, cpm_achieved_brl, deal_score, is_synthetic, seats_available, observed_at)
      SELECT s.id, s.route_id, s.cabin, s.kind, s.program, s.depart_date, s.cash_brl, s.miles, s.taxes_brl,
        s.cpm_achieved_brl, s.deal_score, s.is_synthetic, s.seats_available, s.observed_at
      FROM stored s
      LEFT JOIN LATERAL (
        SELECT id, cash_brl, miles, taxes_brl, seats_available, observed_at FROM fare_snapshot_history
        WHERE fare_snapshot_id = s.id ORDER BY observed_at DESC, id DESC LIMIT 1
      ) prev ON true
      WHERE prev.id IS NULL
        OR (s.observed_at AT TIME ZONE 'UTC')::date > (prev.observed_at AT TIME ZONE 'UTC')::date
        OR s.seats_available IS DISTINCT FROM prev.seats_available OR
        ${["cash_brl", "miles", "taxes_brl"].map(column => `(s.${column} IS DISTINCT FROM prev.${column} AND
          (s.${column} IS NULL OR prev.${column} IS NULL OR abs(s.${column} - prev.${column}) >= abs(prev.${column}) * 0.03))`).join(" OR ")}
    )
    SELECT id, route_id, offer_fingerprint, raw_meta, expires_at FROM stored`, [JSON.stringify(updates.map(toSnapshotRow))]);
  return rows.map(snapshot);
}

interface HistoryRow {
  route_id: string; kind: FareKind; program: string | null; depart_date: string; is_synthetic: boolean;
  observed_at: Date; cash_brl: string | null; miles: number | null; taxes_brl: string | null; deal_score: number | null; seats_available: number | null;
}
interface FxRow { currency: string; quoted_at: Date; bulletin: string; buy: string; sell: string; is_synthetic: boolean }

const alertFields = [
  ["name", "name", "text"], ["originIatas", "origin_iatas", "text[]"], ["destinationIatas", "destination_iatas", "text[]"],
  ["departFrom", "depart_from", "date"], ["departTo", "depart_to", "date"], ["cabins", "cabins", "text[]"],
  ["mode", "mode", "text"], ["programs", "programs", "text[]"], ["maxCashBrl", "max_cash_brl", "numeric"],
  ["maxMiles", "max_miles", "integer"], ["minCpmBrl", "min_cpm_brl", "numeric"], ["userCpmCostBrl", "user_cpm_cost_brl", "numeric"],
  ["minDealScore", "min_deal_score", "smallint"], ["verdictFilter", "verdict_filter", "text[]"], ["directOnly", "direct_only", "boolean"],
  ["minSeats", "min_seats", "smallint"], ["cooldownSeconds", "cooldown_seconds", "integer"], ["isActive", "is_active", "boolean"],
] as const;
const alertColumns = (alias: string) => `${alias}.*, ${alias}.depart_from::text AS depart_from, ${alias}.depart_to::text AS depart_to`;
interface AlertRow extends Record<string, unknown> {
  id: string; public_id: string; owner_id: string; telegram_link_id: string;
  last_triggered_at: Date | null; created_at: Date; updated_at: Date;
}
function alert(row: AlertRow): AlertRuleDTO {
  return alertRuleSchema.parse({
    ...Object.fromEntries(alertFields.map(([field, column, type]) => [field, type === "numeric" && row[column] !== null
      ? Number(row[column]) : row[column]])),
    id: row.id, publicId: row.public_id, ownerId: row.owner_id, telegramLinkId: row.telegram_link_id,
    lastTriggeredAt: timestamp(row.last_triggered_at), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
  });
}
interface LinkRow {
  id: string; public_id: string; owner_id: string; status: TelegramLink["status"]; telegram_chat_id: string | null;
  telegram_username: string | null; consent_accepted_at: Date | null; max_alerts_per_day: number;
}
function link(row: LinkRow): TelegramLink {
  return { id: row.id, publicId: row.public_id, ownerId: row.owner_id, status: row.status, chatId: row.telegram_chat_id,
    username: row.telegram_username, consentAcceptedAt: timestamp(row.consent_accepted_at), maxAlertsPerDay: row.max_alerts_per_day };
}
async function findLink(db: Queryable, ownerId: string): Promise<LinkRow | undefined> {
  const { rows } = await db.query<LinkRow>(`SELECT * FROM telegram_links WHERE owner_id = $1
    ORDER BY (status = 'linked') DESC, (status = 'pending') DESC, id LIMIT 1`, [ownerId]);
  return rows[0];
}
async function ensureLink(db: Queryable, ownerId: string): Promise<LinkRow> {
  await db.query("SELECT pg_advisory_xact_lock(hashtext('travel-vision:telegram'), hashtext($1))", [ownerId]);
  const existing = await findLink(db, ownerId);
  if (existing) return existing;
  const { rows } = await db.query<LinkRow>("INSERT INTO telegram_links (owner_id) VALUES ($1) RETURNING *", [ownerId]);
  return rows[0];
}

class PostgresProviderBudget implements ProviderBudget {
  constructor(private readonly pool: Pool) {}
  async take(providerId: string, now: Date, tier: number, dailyLimit: number, requestsPerMinute: number) {
    return transaction(this.pool, true, async db => {
      const date = civil(now);
      await db.query("INSERT INTO monitoring_provider_budget (provider_id, day) VALUES ($1, $2) ON CONFLICT DO NOTHING", [providerId, date]);
      const { rows: [row] } = await db.query<{ day: string; calls: number; recent: string[]; blocked_until: string }>(
        "SELECT day::text, calls, recent, blocked_until FROM monitoring_provider_budget WHERE provider_id = $1 FOR UPDATE", [providerId]);
      const time = now.getTime();
      const blockedUntil = Number(row.blocked_until);
      if (blockedUntil > time) return { errorCode: "RATE_LIMITED" as const, retryAfterSec: Math.ceil((blockedUntil - time) / 1000) };
      const calls = row.day === date ? row.calls : 0;
      const recent = row.recent.map(Number).filter(hit => time - hit < 60_000);
      if (calls >= (tier === 0 ? dailyLimit : Math.ceil(dailyLimit * 0.9))) {
        return { errorCode: "QUOTA_EXCEEDED" as const, retryAfterSec: Math.ceil((Date.parse(date) + DAY_MS - time) / 1000) };
      }
      if (recent.length >= requestsPerMinute) {
        return { errorCode: "RATE_LIMITED" as const, retryAfterSec: Math.ceil((Math.min(...recent) + 60_000 - time) / 1000) };
      }
      await db.query("UPDATE monitoring_provider_budget SET day = $2, calls = $3, recent = $4 WHERE provider_id = $1",
        [providerId, date, calls + 1, [...recent, time]]);
      return null;
    });
  }
  async defer(providerId: string, until: Date) {
    await transaction(this.pool, true, async db => {
      await db.query(`UPDATE monitoring_provider_budget SET blocked_until = GREATEST(blocked_until, $2) WHERE provider_id = $1`,
        [providerId, until.getTime()]);
    });
  }
}

async function assertAlertCapacity(db: Queryable, ownerId: string) {
  const { rows: [result] } = await db.query<{ count: number }>(
    "SELECT count(*)::integer AS count FROM alert_rules WHERE owner_id = $1 AND is_active", [ownerId]);
  if (result.count >= MAX_ACTIVE_ALERTS) throw new AlertLimitExceeded("Você pode manter até 10 alertas ativos.");
}

export class PostgresMonitoringRepository implements MonitoringRepository {
  readonly budget: ProviderBudget;
  constructor(private readonly api: Pool, private readonly worker: Pool) {
    this.budget = new PostgresProviderBudget(worker);
  }

  verifyWorkerRole() { return verifyWorkerRole(this.worker); }

  async ensureRoutes(inputs: RouteInput[], now: Date, options?: EnsureRoutesOptions) {
    return transaction(this.api, false, db => ensureRoutes(db, inputs, now, options));
  }

  async prioritizeRoutes(ids: string[], now: Date, mode: ExploreQuery["mode"]) {
    if (!ids.length) return false;
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<{ queued: boolean }>(`
        WITH targets AS (
          SELECT id FROM routes WHERE id = ANY($1::bigint[]) AND is_active ORDER BY id FOR UPDATE SKIP LOCKED
        )
        UPDATE routes r SET search_hits_24h = CASE
          WHEN r.search_hits_since > $2::timestamptz - interval '24 hours' THEN r.search_hits_24h + 1 ELSE 1 END,
          search_hits_since = CASE WHEN r.search_hits_since > $2::timestamptz - interval '24 hours' THEN r.search_hits_since ELSE $2 END
        FROM targets WHERE r.id = targets.id
        RETURNING (refresh_status = 'idle' OR locked_at <= $2::timestamptz - interval '10 minutes')
          AND (($3 <> 'award' AND next_cash_refresh_at <= $2) OR ($3 <> 'cash' AND next_award_refresh_at <= $2)) AS queued`,
      [ids, now, mode]);
      return rows.some(row => row.queued);
    });
  }

  async routeStates(filters: RouteFilters) {
    const sql = new SqlFilters();
    sql.clauses.push("r.is_active");
    sql.routes(filters, "r.");
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<RouteRow>(`SELECT ${dateColumns("r")} FROM routes r WHERE ${sql.where()} ORDER BY r.id`, sql.params);
      return rows.map(route);
    });
  }

  async claim(limit: number, workerId: string, now: Date): Promise<RouteClaim[]> {
    return transaction(this.worker, true, async db => {
      const { rows } = await db.query<RouteRow>(`
        WITH due AS (
          SELECT id FROM routes WHERE is_active
            AND (refresh_status = 'idle' OR locked_at <= $1::timestamptz - interval '10 minutes')
            AND (next_cash_refresh_at <= $1 OR next_award_refresh_at <= $1)
          ORDER BY priority_score DESC,
            CASE WHEN search_hits_since > $1::timestamptz - interval '24 hours' THEN search_hits_24h ELSE 0 END DESC, LEAST(next_cash_refresh_at, next_award_refresh_at), id
          LIMIT $2 FOR UPDATE SKIP LOCKED
        ), claimed AS (
          UPDATE routes r SET refresh_status = 'processing', locked_by = $3, lock_token = gen_random_uuid(), locked_at = $1
          FROM due WHERE r.id = due.id RETURNING r.*
        )
        SELECT ${dateColumns("claimed")}, (
          SELECT count(*)::integer FROM alert_rules a WHERE a.is_active AND a.depart_to >= ($1 AT TIME ZONE 'UTC')::date
            AND a.origin_iatas @> ARRAY[claimed.origin_iata] AND a.destination_iatas @> ARRAY[claimed.destination_iata]
            AND claimed.cabin = ANY(a.cabins)
        ) AS active_alerts_count FROM claimed`, [now, limit, workerId]);
      return rows.map(row => ({ ...route(row), lockToken: row.lock_token }));
    });
  }

  async claimRoutes(ids: string[], workerId: string, now: Date): Promise<RouteClaim[]> {
    if (!ids.length) return [];
    return transaction(this.worker, true, async db => {
      const { rows } = await db.query<RouteRow>(`
        WITH targets AS (
          SELECT id FROM routes WHERE id = ANY($2::bigint[]) AND is_active
            AND (refresh_status = 'idle' OR locked_at <= $1::timestamptz - interval '10 minutes')
          ORDER BY id FOR UPDATE SKIP LOCKED
        ), claimed AS (
          UPDATE routes r SET refresh_status = 'processing', locked_by = $3, lock_token = gen_random_uuid(), locked_at = $1
          FROM targets WHERE r.id = targets.id RETURNING r.*
        )
        SELECT ${dateColumns("claimed")}, (
          SELECT count(*)::integer FROM alert_rules a WHERE a.is_active AND a.depart_to >= ($1 AT TIME ZONE 'UTC')::date
            AND a.origin_iatas @> ARRAY[claimed.origin_iata] AND a.destination_iatas @> ARRAY[claimed.destination_iata]
            AND claimed.cabin = ANY(a.cabins)
        ) AS active_alerts_count FROM claimed ORDER BY claimed.id`, [now, [...new Set(ids)], workerId]);
      return rows.map(row => ({ ...route(row), lockToken: row.lock_token }));
    });
  }

  async finish(claim: RouteClaim, change: RefreshCommit, now: Date): Promise<SnapshotRecord[] | null> {
    return transaction(this.worker, true, async db => {
      const { cash, award } = change.updates;
      const failures = Math.max(cash?.consecutiveFailures ?? claim.cashFailures, award?.consecutiveFailures ?? claim.awardFailures);
      const failure = cash?.errorCode ? cash : award?.errorCode ? award : undefined;
      const updated = await db.query(`
        UPDATE routes SET refresh_status = 'idle', locked_by = NULL, lock_token = NULL, locked_at = NULL,
          last_cash_status = COALESCE($3, last_cash_status), last_award_status = COALESCE($4, last_award_status),
          cash_provider_id = COALESCE($5, cash_provider_id), award_provider_id = COALESCE($6, award_provider_id),
          last_cash_fetched_at = COALESCE($7, last_cash_fetched_at), last_award_fetched_at = COALESCE($8, last_award_fetched_at),
          next_cash_refresh_at = CASE WHEN active_alerts_count > $18 THEN LEAST(next_cash_refresh_at, COALESCE($9, next_cash_refresh_at)) ELSE COALESCE($9, next_cash_refresh_at) END, next_award_refresh_at = COALESCE($10, CASE WHEN $24::timestamptz IS NOT NULL AND active_alerts_count = 0
            AND last_award_status IS NULL AND tier > 0
            THEN GREATEST(next_award_refresh_at, $24::timestamptz) ELSE next_award_refresh_at END),
          next_cash_date = CASE WHEN $3::text IS NOT NULL THEN $11::date ELSE next_cash_date END,
          next_award_date = CASE WHEN $4::text IS NOT NULL THEN $12::date ELSE next_award_date END,
          cash_failures = COALESCE($13, cash_failures), award_failures = COALESCE($14, award_failures),
          consecutive_failures = $15::smallint, last_error_code = CASE WHEN $15::smallint = 0 THEN NULL ELSE COALESCE($16, last_error_code) END,
          last_error_message = CASE WHEN $15::smallint = 0 THEN NULL ELSE COALESCE($17, last_error_message) END,
          active_alerts_count = GREATEST(active_alerts_count, $18), tier = COALESCE($19, tier), priority_score = COALESCE($20, priority_score),
          ttl_cash_seconds = COALESCE($21, ttl_cash_seconds), ttl_award_seconds = COALESCE($22, ttl_award_seconds)
        WHERE id = $1 AND lock_token = $2 AND locked_at > $23::timestamptz - interval '10 minutes' RETURNING id`, [
        claim.id, claim.lockToken, cash?.status, award?.status, cash?.providerId, award?.providerId,
        cash?.status === "PROVIDER_ERROR" ? null : cash?.fetchedAt, award?.status === "PROVIDER_ERROR" ? null : award?.fetchedAt,
        cash?.nextRefreshAt, award?.nextRefreshAt, cash?.nextDate, award?.nextDate, cash?.consecutiveFailures,
        award?.consecutiveFailures, failures, failure?.errorCode, failure?.errorMessage, claim.activeAlerts,
        change.policy?.tier, change.policy && Math.max(0, change.policy.priority - failures * 50), change.policy?.cash, change.policy?.award, now,
        award ? null : change.deferAwardUntil ?? null,
      ]);
      if (!updated.rowCount) return null;
      if (change.invalidate.length) {
        await db.query(`UPDATE fare_snapshots f SET is_active = false
          FROM jsonb_to_recordset($2) AS scope(kind text, "providerId" text, "departDate" date)
          WHERE f.route_id = $1 AND f.kind = scope.kind AND f.provider_id = scope."providerId"
            AND f.depart_date = scope."departDate" AND f.return_date IS NULL AND f.is_active`,
        [claim.id, JSON.stringify(change.invalidate)]);
      }
      if (change.replaceChannels?.length) {
        for (const scope of change.replaceChannels) {
          await db.query(`UPDATE fare_snapshots SET is_active = false
            WHERE route_id = $1 AND kind = $2 AND provider_id = $3 AND is_active
              AND depart_date BETWEEN $4::date AND $5::date
              AND NOT (offer_fingerprint = ANY($6::text[]))`,
          [claim.id, scope.kind, scope.providerId, scope.departFrom, scope.departTo, scope.keepFingerprints]);
        }
      }
      if (change.history?.length) {
        await db.query(`INSERT INTO fare_snapshot_history (route_id, cabin, kind, program, depart_date, cash_brl,
          miles, taxes_brl, deal_score, is_synthetic, observed_at)
          SELECT $1, $2, kind, program, "departDate", "cashBrl", miles, "taxesBrl", "dealScore", "isSynthetic", "observedAt"
          FROM jsonb_to_recordset($3) AS data(kind text, program text, "departDate" date, "cashBrl" numeric, miles integer,
            "taxesBrl" numeric, "dealScore" smallint, "isSynthetic" boolean, "observedAt" timestamptz)`,
        [claim.id, claim.cabin, JSON.stringify(change.history)]);
      }
      return upsertSnapshots(db, change.snapshots);
    });
  }

  async routeSnapshots(routeId: string) {
    return transaction(this.worker, true, async db => {
      const { rows } = await db.query<SnapshotRow>(`SELECT id, route_id, offer_fingerprint, raw_meta, expires_at
        FROM fare_snapshots WHERE route_id = $1 AND is_active`, [routeId]);
      return rows.map(snapshot);
    });
  }

  async listSnapshots(query: SnapshotQuery) {
    const sql = new SqlFilters();
    sql.clauses.push("f.is_active AND f.deal_score IS NOT NULL");
    sql.routes(query, "f.");
    sql.add(query.synthetic, p => "f.is_synthetic = " + p);
    sql.add(query.today, p => "f.depart_date >= " + p);
    sql.add(query.departFrom, p => "f.depart_date >= " + p);
    sql.add(query.departTo, p => "f.depart_date <= " + p);
    sql.add(query.mode === "both" ? undefined : query.mode, p => "f.kind = " + p);
    sql.add(query.programs ? expandProgramFilter(query.programs) : undefined, p => "(f.kind = 'cash' OR f.program = ANY(" + p + "::text[]))");
    sql.add(query.maxMiles, p => "(f.kind = 'cash' OR f.miles <= " + p + ")");
    sql.add(query.minSeats, p => "(f.kind = 'cash' OR f.seats_available >= " + p + ")");
    sql.add(query.minDealScore, p => "f.deal_score >= " + p);
    sql.add(query.verdict, p => "f.verdict = " + p);
    if (query.directOnly) sql.clauses.push("f.stops = 0");
    if (query.cursor) {
      const [score, id] = query.cursor.split(":");
      const first = sql.parameter(Number(score));
      const second = sql.parameter(id);
      sql.clauses.push(`f.deal_score <= ${first} AND (f.deal_score < ${first} OR f.id > ${second})`);
    }
    const limit = sql.parameter(query.limit + (query.lookahead === false ? 0 : 1));
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<SnapshotRow>(`SELECT f.id, f.route_id, f.offer_fingerprint, f.raw_meta, f.expires_at
        FROM fare_snapshots f ${query.region ? "JOIN routes r ON r.id = f.route_id" : ""} WHERE ${sql.where()}
        ORDER BY f.deal_score DESC, f.id ASC LIMIT ${limit}`, sql.params);
      return rows.map(snapshot);
    });
  }

  async dailyLowestCash(query: DailyCashQuery): Promise<DailyCashRow[]> {
    if (!query.origins.length || !query.destinations.length) return [];
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<{
        depart_date: string;
        cash_brl: string;
        stops: number | null;
        carrier: string | null;
        provider_id: string;
        observed_at: Date;
        offer_fingerprint: string;
      }>(
        `SELECT DISTINCT ON (f.depart_date)
           f.depart_date::text AS depart_date,
           f.cash_brl,
           f.stops,
           f.operating_carriers[1] AS carrier,
           f.provider_id,
           f.observed_at,
           f.offer_fingerprint
         FROM fare_snapshots f
         WHERE f.is_active
           AND f.kind = 'cash'
           AND f.return_date IS NULL
           AND f.cabin = $1
           AND f.is_synthetic = $2
           AND f.origin_iata = ANY($3::text[])
           AND f.destination_iata = ANY($4::text[])
           AND f.depart_date BETWEEN $5::date AND $6::date
           AND f.depart_date >= $7::date
           AND f.cash_brl IS NOT NULL AND f.cash_brl > 0
           AND ($8::boolean IS NOT TRUE OR f.stops = 0)
         ORDER BY f.depart_date ASC, f.cash_brl ASC, f.observed_at DESC`,
        [
          query.cabin,
          query.synthetic,
          query.origins,
          query.destinations,
          query.departFrom,
          query.departTo,
          query.today,
          Boolean(query.directOnly),
        ],
      );
      return rows.map(row => ({
        departDate: row.depart_date,
        cashBrl: Number(row.cash_brl),
        stops: row.stops,
        carrier: row.carrier,
        providerId: row.provider_id,
        observedAt: iso(row.observed_at),
        fingerprint: row.offer_fingerprint,
      }));
    });
  }

  async history({ routeIds, since, until, synthetic }: HistoryFilter) {
    if (!routeIds.length) return [];
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<HistoryRow>(`SELECT route_id, kind, program, depart_date::text, is_synthetic, observed_at,
        cash_brl, miles, taxes_brl, deal_score, seats_available FROM fare_snapshot_history
        WHERE route_id = ANY($1::bigint[]) AND observed_at BETWEEN $2 AND $3 AND is_synthetic = $4`, [routeIds, since, until, synthetic]);
      return rows.map(row => ({ routeId: row.route_id, kind: row.kind, program: row.program ?? undefined, departDate: row.depart_date,
        isSynthetic: row.is_synthetic, observedAt: iso(row.observed_at), cashBrl: number(row.cash_brl), miles: row.miles,
        taxesBrl: number(row.taxes_brl), dealScore: row.deal_score, seatsAvailable: row.seats_available ?? undefined }));
    });
  }

  async latestFx(now: Date, synthetic: boolean) {
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<FxRow>(`SELECT DISTINCT ON (currency) * FROM fx_rates
        WHERE is_synthetic = $1 AND quoted_at BETWEEN $2 AND $3 AND source_id = 'bcb-ptax'
        ORDER BY currency, (bulletin = 'Fechamento') DESC, quoted_at DESC, bulletin`, [synthetic, new Date(now.getTime() - 7 * DAY_MS), now]);
      return selectFx(rows.map(row => ({ currency: row.currency, buy: Number(row.buy), sell: Number(row.sell),
        quotedAt: iso(row.quoted_at), bulletin: row.bulletin, ...(row.is_synthetic ? { isSynthetic: true as const } : {}) })), now, synthetic);
    });
  }

  async storeFx(rates: FxObservation[]) {
    if (!rates.length) return;
    await transaction(this.worker, true, async db => {
      await db.query(`INSERT INTO fx_rates (currency, quoted_at, bulletin, buy, sell, is_synthetic)
        SELECT DISTINCT ON (currency, "quotedAt", bulletin, COALESCE("isSynthetic", false))
          currency, "quotedAt", bulletin, buy, sell, COALESCE("isSynthetic", false)
        FROM jsonb_to_recordset($1) AS data(currency text, "quotedAt" timestamptz, bulletin text, buy numeric, sell numeric, "isSynthetic" boolean)
        ORDER BY currency, "quotedAt", bulletin, COALESCE("isSynthetic", false)
        ON CONFLICT (currency, quoted_at, bulletin, is_synthetic) DO UPDATE SET buy = excluded.buy, sell = excluded.sell`, [JSON.stringify(rates)]);
    });
  }

  async listAlerts(ownerId: string, limit: number, cursor?: string) {
    return transaction(this.api, false, async db => {
      const { rows } = await db.query<AlertRow>(`SELECT ${alertColumns("a")} FROM alert_rules a
        WHERE owner_id = $1 AND id > $2::bigint ORDER BY id LIMIT $3`, [ownerId, cursor ?? "0", limit + 1]);
      const more = rows.length > limit;
      if (more) rows.pop();
      return { items: rows.map(alert), nextCursor: more ? rows[rows.length - 1].id : null };
    }, ownerId);
  }

  async createAlert(ownerId: string, draft: ParsedAlertDraft, now: Date, activation?: AlertActivation) {
    if (!withinAlertRouteLimit(draft)) throw new AlertLimitExceeded("Use até 20 pares de aeroportos por alerta.");
    return transaction(this.api, false, async db => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext('travel-vision:telegram'), hashtext($1))", [ownerId]);
      const linked = activation ? (await db.query<LinkRow>(`SELECT * FROM telegram_links
        WHERE owner_id = $1 AND id = $2 AND status = 'linked' FOR UPDATE`, [ownerId, activation.telegramLinkId])).rows[0]
        : await ensureLink(db, ownerId);
      if (!linked) throw new InactiveTelegramLink();
      if (activation) {
        const claimed = await db.query(`DELETE FROM telegram_alert_drafts
          WHERE owner_id = $1 AND telegram_link_id = $2 AND id = $3 AND expires_at > $4`,
        [ownerId, linked.id, activation.publicId, now]);
        if (!claimed.rowCount) {
          const { rows: [existing] } = await db.query<AlertRow>(`SELECT ${alertColumns("a")} FROM alert_rules a
            WHERE owner_id = $1 AND telegram_link_id = $2 AND public_id = $3`, [ownerId, linked.id, activation.publicId]);
          if (existing) return alert(existing);
          throw new InactiveTelegramLink();
        }
      }
      if (draft.isActive) await assertAlertCapacity(db, ownerId);
      const routes = draft.isActive ? await ensureRoutes(db, alertRoutes(draft), now) : [];
      const { rows: [row] } = await db.query<AlertRow>(`INSERT INTO alert_rules AS a (owner_id, telegram_link_id, created_at, updated_at, public_id,
        ${alertFields.map(([, column]) => column).join(", ")}) VALUES ($1, $2, $3, $3, COALESCE($4::uuid, gen_random_uuid()),
        ${alertFields.map((_, index) => "$" + (index + 5)).join(", ")})
        RETURNING ${alertColumns("a")}`,
      [ownerId, linked.id, now, activation?.publicId, ...alertFields.map(([field]) => draft[field])]);
      await scheduleAlert(db, routes, now, draft.mode);
      return alert(row);
    }, ownerId);
  }

  async patchAlert(ownerId: string, publicId: string, patch: AlertPatch, now: Date, linkId?: string) {
    return transaction(this.api, false, async db => {
      let routes: RouteState[] = [];
      if (patch.isActive) {
        await db.query("SELECT pg_advisory_xact_lock(hashtext('travel-vision:telegram'), hashtext($1))", [ownerId]);
        const { rows: [current] } = await db.query<AlertRow>(`SELECT ${alertColumns("a")} FROM alert_rules a
          WHERE owner_id = $1 AND public_id = $2 AND ($3::bigint IS NULL OR telegram_link_id = $3)
          FOR UPDATE`, [ownerId, publicId, linkId ?? null]);
        if (!current) return null;
        if (!current.is_active) {
          await assertAlertCapacity(db, ownerId);
          routes = await ensureRoutes(db, alertRoutes(alert(current)), now);
        }
      }
      const changes = alertFields.filter(([field]) => field in patch);
      const { rows: [row] } = await db.query<AlertRow>(`UPDATE alert_rules a SET
        ${changes.map(([, column], index) => column + " = $" + (index + 4)).join(", ")}
        WHERE owner_id = $1 AND public_id = $2 AND ($3::bigint IS NULL OR (telegram_link_id = $3 AND EXISTS
          (SELECT 1 FROM telegram_links t WHERE t.id = $3 AND t.owner_id = $1 AND t.status = 'linked')))
        RETURNING ${alertColumns("a")}`,
      [ownerId, publicId, linkId ?? null, ...changes.map(([field]) => patch[field as keyof AlertPatch])]);
      if (!row) return null;
      const updated = alert(row);
      await scheduleAlert(db, routes, now, updated.mode);
      return updated;
    }, ownerId);
  }

  async deleteAlert(ownerId: string, publicId: string, linkId?: string) {
    return transaction(this.api, false, async db => Boolean((await db.query(
      `DELETE FROM alert_rules WHERE owner_id = $1 AND public_id = $2 AND ($3::bigint IS NULL OR (telegram_link_id = $3 AND EXISTS
        (SELECT 1 FROM telegram_links t WHERE t.id = $3 AND t.owner_id = $1 AND t.status = 'linked')))`, [ownerId, publicId, linkId ?? null])).rowCount), ownerId);
  }

  async getTelegramLink(ownerId: string) {
    return transaction(this.api, false, async db => {
      const row = await findLink(db, ownerId);
      return row ? link(row) : null;
    }, ownerId);
  }

  async linkTelegram(ownerId: string, input: TelegramLinkInput) {
    return transaction(this.api, false, async db => {
      const existing = await ensureLink(db, ownerId);
      const { rows: [row] } = await db.query<LinkRow>(`UPDATE telegram_links SET status = 'linked', telegram_chat_id = $3,
        telegram_username = $4, consent_accepted_at = $5, max_alerts_per_day = COALESCE($6, max_alerts_per_day),
        link_token_hash = NULL, link_token_expires_at = NULL
        WHERE owner_id = $1 AND id = $2 AND (telegram_chat_id IS NULL OR telegram_chat_id = $3)
          AND NOT EXISTS (SELECT 1 FROM telegram_links t WHERE t.owner_id = $1 AND t.telegram_chat_id <> $3)
        RETURNING *`,
      [ownerId, existing.id, input.chatId, input.username, input.consentAcceptedAt, input.maxAlertsPerDay]);
      if (!row) throw new InactiveTelegramLink();
      return link(row);
    }, ownerId);
  }

  async unlinkTelegram(ownerId: string) {
    return transaction(this.api, false, async db => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext('travel-vision:telegram'), hashtext($1))", [ownerId]);
      return Boolean((await db.query("DELETE FROM telegram_links WHERE owner_id = $1", [ownerId])).rowCount);
    }, ownerId);
  }

  async matchingAlerts(snapshots: SnapshotRecord[]) {
    if (!snapshots.length) return [];
    return transaction(this.worker, true, async db => {
      const { rows } = await db.query<AlertRow>(`SELECT ${alertColumns("a")} FROM alert_rules a
        JOIN telegram_links t ON t.id = a.telegram_link_id AND t.owner_id = a.owner_id AND t.status = 'linked'
        WHERE a.is_active AND EXISTS (
          SELECT 1 FROM jsonb_to_recordset($1) AS s(origin text, destination text, cabin text, "departDate" date)
          WHERE a.origin_iatas @> ARRAY[s.origin] AND a.destination_iatas @> ARRAY[s.destination]
            AND s.cabin = ANY(a.cabins) AND s."departDate" BETWEEN a.depart_from AND a.depart_to
        )`, [JSON.stringify(snapshots.map(({ fare: { origin, destination, cabin, departDate } }) => ({ origin, destination, cabin, departDate })))]);
      return rows.map(alert);
    });
  }

  async recentSnapshotsForActiveAlerts(since: Date, now: Date, limit = 200, afterId = "0"): Promise<SnapshotRecord[]> {
    return transaction(this.worker, true, async db => {
      const { rows } = await db.query<SnapshotRow>(
        `SELECT f.id, f.route_id, f.offer_fingerprint, f.raw_meta, f.expires_at
         FROM fare_snapshots f
         WHERE f.is_active
           AND f.expires_at > $2::timestamptz
           AND f.updated_at >= $1::timestamptz AND f.id > $4::bigint
           AND f.depart_date >= ($2 AT TIME ZONE 'UTC')::date
           AND EXISTS (
             SELECT 1 FROM alert_rules a
             JOIN telegram_links t ON t.id = a.telegram_link_id AND t.owner_id = a.owner_id AND t.status = 'linked'
             WHERE a.is_active
               AND a.depart_to >= ($2 AT TIME ZONE 'UTC')::date
               AND a.origin_iatas @> ARRAY[f.origin_iata]
               AND a.destination_iatas @> ARRAY[f.destination_iata]
               AND f.cabin = ANY(a.cabins)
               AND f.depart_date BETWEEN a.depart_from AND a.depart_to
           )
         ORDER BY f.id ASC
         LIMIT $3`,
        [since, now, limit, afterId],
      );
      return rows.map(snapshot);
    });
  }

  async reserveNotification(candidate: NotificationCandidate, now: Date) {
    const { ownerId, telegramLinkId, alertRuleId, price, dealScore } = candidate;
    return transaction(this.worker, true, async db => {
      const { rows: [linked] } = await db.query<{ max_alerts_per_day: number }>(
        "SELECT max_alerts_per_day FROM telegram_links WHERE id = $1 AND owner_id = $2 AND status = 'linked' FOR UPDATE", [telegramLinkId, ownerId]);
      if (!linked) return null;
      const { rows: [rule] } = await db.query<{ cooldown_seconds: number }>(
        `SELECT cooldown_seconds FROM alert_rules WHERE id = $1 AND owner_id = $2
          AND telegram_link_id = $3 AND is_active FOR UPDATE`, [alertRuleId, ownerId, telegramLinkId]);
      if (!rule) return null;
      const scope = notificationScope(candidate);
      const { rows: [count] } = await db.query<{ total: number }>(`SELECT count(*)::integer AS total FROM sent_notifications
        WHERE telegram_link_id = $1 AND delivery_status IN ('queued', 'sent') AND created_at >= $2 AND created_at < $3`,
      [telegramLinkId, new Date(civil(now)), new Date(Date.parse(civil(now)) + DAY_MS)]);
      const { rows: [latest] } = await db.query<{ created_at: Date; price: string; score: number }>(`
        SELECT created_at, payload_summary->>'price' AS price, snapshot_deal_score AS score FROM sent_notifications
        WHERE alert_rule_id = $1 AND owner_id = $2 AND payload_summary->>'scope' = $3 AND delivery_status IN ('queued', 'sent')
        ORDER BY created_at DESC, id DESC LIMIT 1`, [alertRuleId, ownerId, scope]);
      const reason = notificationDecision({ now, price, score: dealScore, cooldownSeconds: rule.cooldown_seconds,
        maxPerDay: linked.max_alerts_per_day, sentToday: count.total,
        previous: latest ? { createdAt: iso(latest.created_at), price: Number(latest.price), score: latest.score } : undefined });
      if (reason === "suppress") return null;
      const dedupeKey = buildDedupeKey({ ...candidate, ruleId: alertRuleId, score: dealScore, now, cooldownSeconds: rule.cooldown_seconds });
      const { rows: [saved] } = await db.query<{ id: string }>(`
        INSERT INTO sent_notifications (alert_rule_id, telegram_link_id, owner_id, fare_snapshot_id, dedupe_key, snapshot_cash_brl,
          snapshot_miles, snapshot_cpm_brl, snapshot_deal_score, snapshot_verdict, payload_summary, created_at, next_attempt_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        ON CONFLICT (alert_rule_id, dedupe_key) DO NOTHING RETURNING id`, [
        alertRuleId, telegramLinkId, ownerId, candidate.fareSnapshotId, dedupeKey, candidate.cashBrl, candidate.miles,
        candidate.cpmBrl, dealScore, candidate.verdict, { scope, price, reason, taxesBrl: candidate.taxesBrl }, now, new Date(now.getTime() + NOTIFICATION_LEASE_MS)]);
      if (!saved) return null;
      await db.query("UPDATE alert_rules SET last_triggered_at = $2 WHERE id = $1", [alertRuleId, now]);
      const record: NotificationRecord = { id: saved.id, ownerId, telegramLinkId, alertRuleId, fareSnapshotId: candidate.fareSnapshotId,
        cashBrl: candidate.cashBrl, miles: candidate.miles, taxesBrl: candidate.taxesBrl, cpmBrl: candidate.cpmBrl,
        price, dealScore, verdict: candidate.verdict, dedupeKey, reason, status: "queued", createdAt: iso(now), attempt: 1 };
      return record;
    }, ownerId);
  }

  async claimNotificationRetries(now: Date, limit: number) {
    interface RetryRow extends SnapshotRow {
      notification_id: string; owner_id: string; alert_rule_id: string; telegram_link_id: string;
      created_at: Date; dedupe_key: string; delivery_attempts: number;
      snapshot_cash_brl: string | null; snapshot_miles: number | null; snapshot_cpm_brl: string | null;
      snapshot_deal_score: number; snapshot_verdict: NotificationRecord["verdict"];
      payload_summary: Pick<NotificationRecord, "price" | "reason" | "taxesBrl">;
    }
    return transaction(this.worker, true, async db => {
      // A limpeza de entradas obsoletas não deve ocupar a única vaga da próxima entrega.
      const dueCondition = `n.delivery_status = 'queued' AND (n.next_attempt_at <= $1::timestamptz
        OR (n.next_attempt_at IS NULL AND n.created_at <= $1::timestamptz - interval '2 minutes'))`;
      const { rows } = await db.query<RetryRow>(`WITH expired AS (
        SELECT n.id, n.delivery_attempts >= $3 AS exhausted
        FROM sent_notifications n JOIN alert_rules a ON a.id = n.alert_rule_id
        LEFT JOIN fare_snapshots f ON f.id = n.fare_snapshot_id
        JOIN telegram_links t ON t.id = n.telegram_link_id
        WHERE ${dueCondition} AND (n.delivery_attempts >= $3 OR NOT a.is_active OR t.status <> 'linked'
          OR f.is_active IS NOT TRUE OR f.expires_at <= $1)
        ORDER BY n.next_attempt_at, n.id LIMIT 100 FOR UPDATE OF n SKIP LOCKED
      ), discarded AS (
        UPDATE sent_notifications n SET delivery_status = CASE WHEN expired.exhausted THEN 'failed' ELSE 'suppressed' END,
          next_attempt_at = NULL FROM expired WHERE n.id = expired.id
      ), due AS (
        SELECT n.id FROM sent_notifications n
        JOIN alert_rules a ON a.id = n.alert_rule_id AND a.is_active
        JOIN fare_snapshots f ON f.id = n.fare_snapshot_id AND f.is_active AND f.expires_at > $1
        JOIN telegram_links t ON t.id = n.telegram_link_id AND t.status = 'linked'
        WHERE ${dueCondition} AND n.delivery_attempts < $3
        ORDER BY n.next_attempt_at, n.id LIMIT $2 FOR UPDATE OF n SKIP LOCKED
      ), claimed AS (
        UPDATE sent_notifications n SET
          delivery_attempts = n.delivery_attempts + 1, next_attempt_at = $4::timestamptz
        FROM due WHERE n.id = due.id RETURNING n.*
      )
      SELECT claimed.*, claimed.id AS notification_id, f.id, f.route_id, f.offer_fingerprint, f.raw_meta, f.expires_at
      FROM claimed JOIN fare_snapshots f ON f.id = claimed.fare_snapshot_id WHERE claimed.delivery_status = 'queued'`,
      [now, limit, MAX_NOTIFICATION_ATTEMPTS, new Date(now.getTime() + NOTIFICATION_LEASE_MS)]);
      return rows.map(row => {
        const record: NotificationRecord = { id: row.notification_id, ownerId: row.owner_id, alertRuleId: row.alert_rule_id,
          telegramLinkId: row.telegram_link_id, fareSnapshotId: row.id, dedupeKey: row.dedupe_key,
          cashBrl: number(row.snapshot_cash_brl), miles: row.snapshot_miles, cpmBrl: number(row.snapshot_cpm_brl),
          taxesBrl: row.payload_summary.taxesBrl, price: row.payload_summary.price, reason: row.payload_summary.reason,
          dealScore: row.snapshot_deal_score, verdict: row.snapshot_verdict, status: "queued",
          createdAt: iso(row.created_at), attempt: row.delivery_attempts };
        return { record, snapshot: snapshot(row) };
      });
    });
  }

  async markNotification(ownerId: string, id: string, status: "sent" | "failed" | "suppressed", now: Date, delivery?: NotificationDelivery) {
    const retryAt = status === "failed" && delivery && delivery.attempt < MAX_NOTIFICATION_ATTEMPTS ? delivery.retryAt : undefined;
    return transaction(this.worker, true, async db => Boolean((await db.query(`
      UPDATE sent_notifications SET delivery_status = $3, sent_at = CASE WHEN $3::text = 'sent' THEN $4::timestamptz ELSE NULL END,
        next_attempt_at = $5
      WHERE id = $1 AND owner_id = $2 AND delivery_status = 'queued'
        AND ($6::smallint IS NULL OR delivery_attempts = $6)`,
    [id, ownerId, retryAt ? "queued" : status, now, retryAt, delivery?.attempt])).rowCount), ownerId);
  }

  async pruneStaleData(now: Date, options: PruneOptions = {}): Promise<PruneSummary> {
    const historyRetentionDays = Math.max(1, options.historyRetentionDays ?? 90);
    const inactiveSnapshotDays = Math.max(1, options.inactiveSnapshotDays ?? 7);
    const expiredGraceHours = Math.max(1, options.expiredGraceHours ?? 24);
    const today = civil(now);
    const expiredCutoff = new Date(now.getTime() - expiredGraceHours * 3600_000);
    const inactiveCutoff = new Date(now.getTime() - inactiveSnapshotDays * DAY_MS);
    const historyCutoff = new Date(now.getTime() - historyRetentionDays * DAY_MS);
    return transaction(this.worker, true, async db => {
      const deactivated = await db.query(
        `UPDATE fare_snapshots SET is_active = false
         WHERE is_active AND (depart_date < $1::date OR expires_at <= $2::timestamptz)`,
        [today, expiredCutoff],
      );
      const deletedInactive = await db.query(
        `DELETE FROM fare_snapshots WHERE NOT is_active AND updated_at < $1::timestamptz`,
        [inactiveCutoff],
      );
      const deletedHistory = await db.query(
        `DELETE FROM fare_snapshot_history WHERE observed_at < $1::timestamptz`,
        [historyCutoff],
      );
      const [{ can_prune_cache: canPruneCache }] = (await db.query<{ can_prune_cache: boolean }>(
        `SELECT
           (CASE WHEN to_regclass('public.shared_search_cache') IS NOT NULL
             THEN has_table_privilege(current_user, 'public.shared_search_cache', 'DELETE') ELSE false END)
           AND (CASE WHEN to_regclass('public.shared_refresh_locks') IS NOT NULL
             THEN has_table_privilege(current_user, 'public.shared_refresh_locks', 'DELETE') ELSE false END)
           AND (CASE WHEN to_regclass('public.api_rate_limits') IS NOT NULL
             THEN has_table_privilege(current_user, 'public.api_rate_limits', 'DELETE') ELSE false END)
           AS can_prune_cache`,
      )).rows;
      if (canPruneCache) {
        await db.query(`DELETE FROM shared_search_cache WHERE expires_at <= $1::timestamptz`, [expiredCutoff]);
        await db.query(`DELETE FROM shared_refresh_locks WHERE locked_until <= $1::timestamptz`, [expiredCutoff]);
        await db.query(`DELETE FROM api_rate_limits WHERE expires_at <= $1::timestamptz`, [new Date(now.getTime() - 3600_000)]);
      }
      return {
        deactivatedSnapshots: deactivated.rowCount ?? 0,
        deletedInactiveSnapshots: deletedInactive.rowCount ?? 0,
        deletedHistory: deletedHistory.rowCount ?? 0,
      };
    });
  }

  async close() {
    await this.api.end();
    if (this.worker !== this.api) await this.worker.end();
  }
}

export function createPostgresRepository(env: NodeJS.ProcessEnv) {
  const getMax = (value: string | undefined, fallback: number) => {
    const max = Number(value);
    return Number.isInteger(max) && max > 0 ? max : fallback;
  };
  const workerUrl = requireWorkerUrl(env);
  const api = new Pool({ connectionString: env.DATABASE_URL, max: getMax(env.PG_API_POOL_MAX, 10), connectionTimeoutMillis: 5000 });
  const worker = new Pool({ connectionString: workerUrl,
    max: getMax(env.PG_WORKER_POOL_MAX, 5), connectionTimeoutMillis: 5000, statement_timeout: 30_000, lock_timeout: 3000 });
  for (const [name, pool] of [["API", api], ["worker", worker]] as const) {
    pool.on("error", () => console.error("Conexão PostgreSQL ociosa encerrada no pool " + name + "."));
  }
  return new PostgresMonitoringRepository(api, worker);
}
