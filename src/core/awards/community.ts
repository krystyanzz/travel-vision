import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import type { AwardOfferV2, Cabin } from "../contracts";
import {
  civilDateInSaoPaulo,
  COMMUNITY_MAX_DAYS_AHEAD,
  COMMUNITY_MILES_MAX,
  COMMUNITY_MILES_MIN,
  COMMUNITY_TAXES_MAX_BRL,
  type CommunityQualifier,
  type CommunityReportCreateInput,
  type CommunityReportPublic,
  type CommunityReportsQuery,
} from "../contracts/communityReports";
import { benchmarkForProgram } from "../cpm/benchmarks";
import { round2 } from "../cpm/engine";
import { getSharedAuxPool } from "../db/searchCache";
import { canonicalProgramId, computeTransferPathsForMiles, getAwardProgramMeta } from "./graph";

// ---------------------------------------------------------------------------
// Parâmetros do protocolo
// ---------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export const COMMUNITY_HALF_LIFE_HOURS = { premium: 4, economy: 12 } as const;
export const COMMUNITY_TTL_HOURS = { premium: 24, economy: 48 } as const;
export const COMMUNITY_CORROBORATION_MIN_REPORTS = 3;
export const COMMUNITY_CORROBORATION_TOLERANCE = 0.15;
/** Rotação padrão da chave HMAC do colaborador (7 dias > TTL máximo de 48h). */
export const COMMUNITY_REPORTER_ROTATION_MS = 7 * DAY_MS;

/** Teto plausível de milhas por cabine (trecho só de ida), além dos limites globais do contrato. */
const CABIN_MILES_CEILING: Record<Cabin, number> = {
  economy: 600_000,
  premium_economy: 900_000,
  business: COMMUNITY_MILES_MAX,
  first: COMMUNITY_MILES_MAX,
};

export const COMMUNITY_DISCLAIMER_PT_BR =
  "Relatos voluntários e anônimos da comunidade. Não são assentos garantidos: confirme sempre no site do programa antes de transferir pontos.";

export function isPremiumCabin(cabin: Cabin): boolean {
  return cabin === "business" || cabin === "first";
}

export function communityHalfLifeHours(cabin: Cabin): number {
  return isPremiumCabin(cabin) ? COMMUNITY_HALF_LIFE_HOURS.premium : COMMUNITY_HALF_LIFE_HOURS.economy;
}

export function communityTtlHours(cabin: Cabin): number {
  return isPremiumCabin(cabin) ? COMMUNITY_TTL_HOURS.premium : COMMUNITY_TTL_HOURS.economy;
}

// ---------------------------------------------------------------------------
// Modelo persistido (sem PII)
// ---------------------------------------------------------------------------

export interface StoredCommunityReport {
  id: string;
  origin: string;
  destination: string;
  departDate: string;
  cabin: Cabin;
  program: string;
  miles: number;
  taxesBrl: number | null;
  operatingCarrier: string | null;
  stops: number | null;
  seatsObserved: number | null;
  qualifiers: CommunityQualifier[];
  /** 0 < reliability <= 1 (reservado para reputação futura; padrão 1). */
  reliability: number;
  /** HMAC-SHA256 hex do cliente com chave rotacionável. Nunca exposto. */
  reporterHash: string;
  /** SHA-256 hex do receiptToken. Nunca exposto. */
  receiptHash: string;
  idempotencyKeyHash: string | null;
  reportedAt: string;
  expiresAt: string;
}

export interface CommunityReportsFilter {
  origin: string;
  destination: string;
  cabin?: Cabin;
  departDate?: string;
}

export interface CommunityReportsStore {
  /** Insere ou, se o mesmo colaborador já tem relato no mesmo slot, atualiza mantendo o `id` original. */
  upsert(report: StoredCommunityReport): Promise<{ report: StoredCommunityReport; deduplicated: boolean }>;
  findByIdempotency(reporterHash: string, idempotencyKeyHash: string, now: Date): Promise<StoredCommunityReport | null>;
  listActive(filter: CommunityReportsFilter, now: Date): Promise<StoredCommunityReport[]>;
  getReceiptHash(id: string, reporterHashes?: string[]): Promise<string | null>;
  /** Apaga somente se o `receiptHash` ainda corresponder (proteção contra corrida). */
  deleteById(id: string, receiptHash: string): Promise<boolean>;
  /** Exclusão em cascata por hashes de colaborador (ex.: `/esquecer` no Telegram). */
  deleteByReporterHashes?(reporterHashes: string[]): Promise<number>;
  purgeExpired(now: Date): Promise<number>;
}

/** Pseudonimiza um IP antes de usá-lo como chave persistida no rate limit (`api_rate_limits.bucket_key`). */
export function hashRateLimitClient(clientIp: string): string {
  return createHash("sha256").update(`tv-rl:${clientIp}`).digest("hex").slice(0, 24);
}

function slotKey(r: Pick<StoredCommunityReport, "origin" | "destination" | "departDate" | "cabin" | "program">): string {
  return `${r.origin}|${r.destination}|${r.departDate}|${r.cabin}|${r.program}`;
}

const cloneReport = (r: StoredCommunityReport): StoredCommunityReport => ({ ...r, qualifiers: [...r.qualifiers] });

export class MemoryCommunityReportsStore implements CommunityReportsStore {
  private readonly byId = new Map<string, StoredCommunityReport>();

  async upsert(report: StoredCommunityReport) {
    if (report.idempotencyKeyHash) {
      for (const [id, r] of this.byId) {
        if (
          r.reporterHash === report.reporterHash &&
          r.idempotencyKeyHash === report.idempotencyKeyHash &&
          r.expiresAt <= report.reportedAt
        ) {
          this.byId.delete(id);
        }
      }
    }
    const slot = slotKey(report);
    const existing = [...this.byId.values()].find(
      (r) => r.reporterHash === report.reporterHash && slotKey(r) === slot,
    );
    if (existing) {
      const updated: StoredCommunityReport = { ...cloneReport(report), id: existing.id };
      this.byId.set(existing.id, updated);
      return { report: cloneReport(updated), deduplicated: true };
    }
    this.byId.set(report.id, cloneReport(report));
    return { report: cloneReport(report), deduplicated: false };
  }

  async findByIdempotency(reporterHash: string, idempotencyKeyHash: string, now: Date) {
    const nowIso = now.toISOString();
    const hit = [...this.byId.values()].find(
      (r) => r.reporterHash === reporterHash && r.idempotencyKeyHash === idempotencyKeyHash && r.expiresAt > nowIso,
    );
    return hit ? cloneReport(hit) : null;
  }

  async listActive(filter: CommunityReportsFilter, now: Date) {
    const nowIso = now.toISOString();
    return [...this.byId.values()]
      .filter(
        (r) =>
          r.origin === filter.origin &&
          r.destination === filter.destination &&
          (!filter.cabin || r.cabin === filter.cabin) &&
          (!filter.departDate || r.departDate === filter.departDate) &&
          r.expiresAt > nowIso,
      )
      .map(cloneReport);
  }

  async getReceiptHash(id: string, reporterHashes?: string[]) {
    const report = this.byId.get(id);
    return report && (!reporterHashes || reporterHashes.includes(report.reporterHash)) ? report.receiptHash : null;
  }

  async deleteById(id: string, receiptHash: string) {
    const current = this.byId.get(id);
    if (!current || current.receiptHash !== receiptHash) return false;
    return this.byId.delete(id);
  }

  async deleteByReporterHashes(reporterHashes: string[]) {
    if (!reporterHashes.length) return 0;
    const set = new Set(reporterHashes);
    let removed = 0;
    for (const [id, r] of this.byId) {
      if (set.has(r.reporterHash)) {
        this.byId.delete(id);
        removed++;
      }
    }
    return removed;
  }

  async purgeExpired(now: Date) {
    const nowIso = now.toISOString();
    let removed = 0;
    for (const [id, r] of this.byId) {
      if (r.expiresAt <= nowIso) {
        this.byId.delete(id);
        removed++;
      }
    }
    return removed;
  }

  get size(): number {
    return this.byId.size;
  }
}

interface CommunityReportRow {
  id: string;
  origin_iata: string;
  destination_iata: string;
  depart_date: string;
  cabin: Cabin;
  program: string;
  miles: number;
  taxes_brl: number | null;
  operating_carrier: string | null;
  stops: number | null;
  seats_observed: number | null;
  qualifiers: CommunityQualifier[] | null;
  reliability: number;
  reporter_hash: string;
  receipt_hash: string;
  idempotency_key_hash: string | null;
  reported_at: Date | string;
  expires_at: Date | string;
  deduplicated?: boolean;
}

const RETURNING_COLUMNS = `id::text AS id, origin_iata, destination_iata, depart_date::text AS depart_date, cabin, program,
  miles, taxes_brl::float8 AS taxes_brl, operating_carrier, stops, seats_observed, qualifiers,
  reliability::float8 AS reliability, reporter_hash, receipt_hash, idempotency_key_hash, reported_at, expires_at`;

const toIso = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString();

function rowToReport(row: CommunityReportRow): StoredCommunityReport {
  return {
    id: row.id,
    origin: row.origin_iata,
    destination: row.destination_iata,
    departDate: row.depart_date,
    cabin: row.cabin,
    program: row.program,
    miles: Number(row.miles),
    taxesBrl: row.taxes_brl === null ? null : Number(row.taxes_brl),
    operatingCarrier: row.operating_carrier,
    stops: row.stops === null ? null : Number(row.stops),
    seatsObserved: row.seats_observed === null ? null : Number(row.seats_observed),
    qualifiers: row.qualifiers ?? [],
    reliability: Number(row.reliability),
    reporterHash: row.reporter_hash,
    receiptHash: row.receipt_hash,
    idempotencyKeyHash: row.idempotency_key_hash,
    reportedAt: toIso(row.reported_at),
    expiresAt: toIso(row.expires_at),
  };
}

/**
 * Store PostgreSQL (`community_award_reports`, migration 0009). Somente SQL parametrizado e
 * statements únicos/atômicos — nenhuma chamada HTTP ocorre durante transação.
 */
export class PostgresCommunityReportsStore implements CommunityReportsStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async upsert(report: StoredCommunityReport) {
    if (report.idempotencyKeyHash) {
      await this.pool.query(
        `DELETE FROM community_award_reports
         WHERE reporter_hash = $1 AND idempotency_key_hash = $2 AND expires_at <= $3::timestamptz`,
        [report.reporterHash, report.idempotencyKeyHash, report.reportedAt],
      );
    }
    const { rows } = await this.pool.query<CommunityReportRow>(
      `INSERT INTO community_award_reports (
         id, origin_iata, destination_iata, depart_date, cabin, program, miles, taxes_brl,
         operating_carrier, stops, seats_observed, qualifiers, reliability, reporter_hash,
         receipt_hash, idempotency_key_hash, reported_at, expires_at)
       VALUES ($1::uuid, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13, $14, $15, $16,
               $17::timestamptz, $18::timestamptz)
       ON CONFLICT (reporter_hash, origin_iata, destination_iata, depart_date, cabin, program) DO UPDATE SET
         miles = EXCLUDED.miles,
         taxes_brl = EXCLUDED.taxes_brl,
         operating_carrier = EXCLUDED.operating_carrier,
         stops = EXCLUDED.stops,
         seats_observed = EXCLUDED.seats_observed,
         qualifiers = EXCLUDED.qualifiers,
         receipt_hash = EXCLUDED.receipt_hash,
         idempotency_key_hash = EXCLUDED.idempotency_key_hash,
         reported_at = EXCLUDED.reported_at,
         expires_at = EXCLUDED.expires_at
       RETURNING ${RETURNING_COLUMNS}, (xmax <> 0) AS deduplicated`,
      [
        report.id,
        report.origin,
        report.destination,
        report.departDate,
        report.cabin,
        report.program,
        report.miles,
        report.taxesBrl,
        report.operatingCarrier,
        report.stops,
        report.seatsObserved,
        report.qualifiers,
        report.reliability,
        report.reporterHash,
        report.receiptHash,
        report.idempotencyKeyHash,
        report.reportedAt,
        report.expiresAt,
      ],
    );
    const row = rows[0];
    if (!row) throw new Error("community_award_reports upsert returned no row");
    return { report: rowToReport(row), deduplicated: Boolean(row.deduplicated) };
  }

  async findByIdempotency(reporterHash: string, idempotencyKeyHash: string, now: Date) {
    const { rows } = await this.pool.query<CommunityReportRow>(
      `SELECT ${RETURNING_COLUMNS} FROM community_award_reports
       WHERE reporter_hash = $1 AND idempotency_key_hash = $2 AND expires_at > $3::timestamptz
       LIMIT 1`,
      [reporterHash, idempotencyKeyHash, now.toISOString()],
    );
    return rows[0] ? rowToReport(rows[0]) : null;
  }

  async listActive(filter: CommunityReportsFilter, now: Date) {
    const { rows } = await this.pool.query<CommunityReportRow>(
      `SELECT ${RETURNING_COLUMNS} FROM community_award_reports
       WHERE origin_iata = $1 AND destination_iata = $2
         AND ($3::text IS NULL OR cabin = $3::text)
         AND ($4::date IS NULL OR depart_date = $4::date)
         AND expires_at > $5::timestamptz
       ORDER BY depart_date ASC, cabin ASC, program ASC, reported_at DESC
       LIMIT 2000`,
      [filter.origin, filter.destination, filter.cabin ?? null, filter.departDate ?? null, now.toISOString()],
    );
    return rows.map(rowToReport);
  }

  async getReceiptHash(id: string, reporterHashes?: string[]) {
    const { rows } = await this.pool.query<{ receipt_hash: string }>(
      `SELECT receipt_hash FROM community_award_reports WHERE id = $1::uuid
        AND ($2::text[] IS NULL OR reporter_hash = ANY($2::text[]))`,
      [id, reporterHashes ?? null],
    );
    return rows[0]?.receipt_hash ?? null;
  }

  async deleteById(id: string, receiptHash: string) {
    const result = await this.pool.query(
      `DELETE FROM community_award_reports WHERE id = $1::uuid AND receipt_hash = $2`,
      [id, receiptHash],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async deleteByReporterHashes(reporterHashes: string[]) {
    if (!reporterHashes.length) return 0;
    const result = await this.pool.query(
      `DELETE FROM community_award_reports WHERE reporter_hash = ANY($1::text[])`,
      [reporterHashes],
    );
    return result.rowCount ?? 0;
  }

  async purgeExpired(now: Date) {
    const result = await this.pool.query(
      `DELETE FROM community_award_reports WHERE expires_at <= $1::timestamptz`,
      [now.toISOString()],
    );
    return result.rowCount ?? 0;
  }
}

// ---------------------------------------------------------------------------
// Runtime (store + segredo HMAC)
// ---------------------------------------------------------------------------

export class CommunityReportsUnavailable extends Error {}

const runtimeGlobal = globalThis as typeof globalThis & {
  travelVisionCommunityStore?: { store: CommunityReportsStore; dbUrl: string | undefined };
  travelVisionCommunityDevSecret?: string;
  travelVisionCommunityStoreOverride?: CommunityReportsStore | null;
};

/** Usa o pool auxiliar compartilhado da API quando `DATABASE_URL` existe; caso contrário, memória local. */
export function getCommunityReportsStore(env: NodeJS.ProcessEnv = process.env): CommunityReportsStore {
  if (runtimeGlobal.travelVisionCommunityStoreOverride) return runtimeGlobal.travelVisionCommunityStoreOverride;
  const dbUrl = env.DATABASE_URL?.trim() || undefined;
  const cached = runtimeGlobal.travelVisionCommunityStore;
  if (cached && cached.dbUrl === dbUrl) return cached.store;
  const pool = dbUrl ? getSharedAuxPool(env) : null;
  if (!pool && env.NODE_ENV === "production" && env.ALLOW_EPHEMERAL_MEMORY_REPO !== "true") {
    throw new CommunityReportsUnavailable("Relatos da comunidade indisponíveis: banco de dados não configurado.");
  }
  const store = pool ? new PostgresCommunityReportsStore(pool) : new MemoryCommunityReportsStore();
  runtimeGlobal.travelVisionCommunityStore = { store, dbUrl };
  return store;
}

export function setCommunityReportsStoreForTest(store: CommunityReportsStore | null): void {
  runtimeGlobal.travelVisionCommunityStoreOverride = store;
}

/**
 * Segredo HMAC do protocolo: `COMMUNITY_REPORT_HMAC_SECRET` (preferido) ou `SESSION_SECRET`.
 * Em produção sem segredo o endpoint fica indisponível; em dev/teste usa segredo efêmero do processo.
 */
export function resolveCommunitySecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.COMMUNITY_REPORT_HMAC_SECRET?.trim() || env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  if (env.NODE_ENV === "production") {
    throw new CommunityReportsUnavailable("Relatos da comunidade indisponíveis: segredo HMAC não configurado.");
  }
  runtimeGlobal.travelVisionCommunityDevSecret ??= randomBytes(32).toString("hex");
  return runtimeGlobal.travelVisionCommunityDevSecret;
}

// ---------------------------------------------------------------------------
// Criptografia (HMAC rotacionável, recibo opaco, comparação em tempo constante)
// ---------------------------------------------------------------------------

const sha256Hex = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

export function hashReceiptToken(token: string): string {
  return sha256Hex(token);
}

export function hashIdempotencyKey(key: string): string {
  return sha256Hex(`community-idem:v1:${key}`);
}

/** HMAC do cliente com chave derivada por janela de rotação: hashes antigos ficam impossíveis de relacionar. */
export function computeReporterHash(
  clientFingerprint: string,
  secret: string,
  now: Date,
  rotationMs: number = COMMUNITY_REPORTER_ROTATION_MS,
): string {
  const bucket = Math.floor(now.getTime() / rotationMs);
  const epochKey = createHmac("sha256", secret).update(`community-reporter:v1:${bucket}`).digest();
  return createHmac("sha256", epochKey).update(clientFingerprint).digest("hex");
}

function issueReceiptToken(secret: string, reporterHash: string, idempotencyKey: string | undefined): string {
  if (idempotencyKey) {
    // Determinístico por (colaborador, Idempotency-Key) para que um replay devolva o mesmo comprovante.
    return createHmac("sha256", secret)
      .update(`community-receipt:v1:${reporterHash}:${idempotencyKey}`)
      .digest("base64url");
  }
  return randomBytes(32).toString("base64url");
}

export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) {
    // Mantém custo constante mesmo com tamanhos diferentes.
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;
export const RECEIPT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

// ---------------------------------------------------------------------------
// Plausibilidade / anti-fraude
// ---------------------------------------------------------------------------

export type CommunityRejectionCode =
  | "UNKNOWN_PROGRAM"
  | "MILES_OUT_OF_RANGE"
  | "TAXES_OUT_OF_RANGE"
  | "DATE_IN_PAST"
  | "DATE_TOO_FAR"
  | "SAME_ORIGIN_DESTINATION"
  | "IDEMPOTENCY_CONFLICT";

export interface CommunityPlausibilityIssue {
  code: CommunityRejectionCode;
  messagePtBr: string;
}

function addDaysCivil(civil: string, days: number): string {
  return new Date(Date.parse(`${civil}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function validateCommunityReportPlausibility(
  input: CommunityReportCreateInput,
  now: Date,
): CommunityPlausibilityIssue[] {
  const issues: CommunityPlausibilityIssue[] = [];
  if (input.origin === input.destination) {
    issues.push({ code: "SAME_ORIGIN_DESTINATION", messagePtBr: "Origem e destino devem ser diferentes." });
  }
  if (!getAwardProgramMeta(input.program)) {
    issues.push({ code: "UNKNOWN_PROGRAM", messagePtBr: "Programa de fidelidade desconhecido." });
  }
  const ceiling = Math.min(COMMUNITY_MILES_MAX, CABIN_MILES_CEILING[input.cabin]);
  if (!Number.isInteger(input.miles) || input.miles < COMMUNITY_MILES_MIN || input.miles > ceiling) {
    issues.push({
      code: "MILES_OUT_OF_RANGE",
      messagePtBr: `Quantidade de milhas fora da faixa plausível (${COMMUNITY_MILES_MIN.toLocaleString("pt-BR")}–${ceiling.toLocaleString("pt-BR")}).`,
    });
  }
  if (input.taxesBrl !== undefined && (!Number.isFinite(input.taxesBrl) || input.taxesBrl < 0 || input.taxesBrl > COMMUNITY_TAXES_MAX_BRL)) {
    issues.push({ code: "TAXES_OUT_OF_RANGE", messagePtBr: "Taxas fora da faixa plausível (R$ 0 a R$ 15.000)." });
  }
  const today = civilDateInSaoPaulo(now);
  if (input.departDate < today) {
    issues.push({ code: "DATE_IN_PAST", messagePtBr: "A data do voo não pode estar no passado." });
  } else if (input.departDate > addDaysCivil(today, COMMUNITY_MAX_DAYS_AHEAD)) {
    issues.push({ code: "DATE_TOO_FAR", messagePtBr: "A data do voo deve estar nos próximos 365 dias." });
  }
  return issues;
}

export class CommunityReportRejected extends Error {
  constructor(readonly issues: CommunityPlausibilityIssue[]) {
    super(issues.map((i) => i.messagePtBr).join(" "));
  }
}

// ---------------------------------------------------------------------------
// Casos de uso
// ---------------------------------------------------------------------------

export function toPublicCommunityReport(r: StoredCommunityReport): CommunityReportPublic {
  return {
    id: r.id,
    origin: r.origin,
    destination: r.destination,
    departDate: r.departDate,
    cabin: r.cabin,
    program: r.program,
    miles: r.miles,
    taxesBrl: r.taxesBrl,
    operatingCarrier: r.operatingCarrier,
    stops: r.stops,
    seatsObserved: r.seatsObserved,
    qualifiers: [...r.qualifiers],
    reportedAt: r.reportedAt,
    expiresAt: r.expiresAt,
  };
}

export interface SubmitCommunityReportContext {
  store: CommunityReportsStore;
  /** Identificador bruto do cliente (ex.: IP). Só é usado em memória para gerar o HMAC. */
  clientFingerprint: string;
  secret: string;
  now: Date;
  idempotencyKey?: string;
  rotationMs?: number;
}

export interface SubmitCommunityReportResult {
  report: CommunityReportPublic;
  receiptToken: string;
  deduplicated: boolean;
  replayed: boolean;
}

export async function submitCommunityReport(
  input: CommunityReportCreateInput,
  ctx: SubmitCommunityReportContext,
): Promise<SubmitCommunityReportResult> {
  const issues = validateCommunityReportPlausibility(input, ctx.now);
  if (issues.length) throw new CommunityReportRejected(issues);

  const reporterHash = computeReporterHash(ctx.clientFingerprint, ctx.secret, ctx.now, ctx.rotationMs);
  const idempotencyKeyHash = ctx.idempotencyKey ? hashIdempotencyKey(ctx.idempotencyKey) : null;
  const receiptToken = issueReceiptToken(ctx.secret, reporterHash, ctx.idempotencyKey);

  const program = canonicalProgramId(input.program);
  const normalizedTaxes = input.taxesBrl === undefined ? null : round2(input.taxesBrl);
  const normalizedCarrier = input.operatingCarrier ?? null;
  const normalizedStops = input.stops ?? null;
  const normalizedSeats = input.seatsObserved ?? null;
  const normalizedQualifiers = [...(input.qualifiers ?? [])].sort();

  if (idempotencyKeyHash) {
    const previous = await ctx.store.findByIdempotency(reporterHash, idempotencyKeyHash, ctx.now);
    if (previous) {
      const samePayload =
        previous.origin === input.origin &&
        previous.destination === input.destination &&
        previous.departDate === input.departDate &&
        previous.cabin === input.cabin &&
        previous.program === program &&
        previous.miles === input.miles &&
        previous.taxesBrl === normalizedTaxes &&
        previous.operatingCarrier === normalizedCarrier &&
        previous.stops === normalizedStops &&
        previous.seatsObserved === normalizedSeats &&
        previous.qualifiers.length === normalizedQualifiers.length &&
        previous.qualifiers.every((q, i) => q === normalizedQualifiers[i]);
      if (!samePayload) {
        throw new CommunityReportRejected([
          { code: "IDEMPOTENCY_CONFLICT", messagePtBr: "Idempotency-Key já utilizada para outro relato." },
        ]);
      }
      if (safeEqualHex(previous.receiptHash, hashReceiptToken(receiptToken))) {
        return { report: toPublicCommunityReport(previous), receiptToken, deduplicated: false, replayed: true };
      }
    }
  }

  const reportedAt = ctx.now.toISOString();
  const expiresAt = new Date(ctx.now.getTime() + communityTtlHours(input.cabin) * HOUR_MS).toISOString();
  const { report, deduplicated } = await ctx.store.upsert({
    id: randomUUID(),
    origin: input.origin,
    destination: input.destination,
    departDate: input.departDate,
    cabin: input.cabin,
    program,
    miles: input.miles,
    taxesBrl: normalizedTaxes,
    operatingCarrier: normalizedCarrier,
    stops: normalizedStops,
    seatsObserved: normalizedSeats,
    qualifiers: normalizedQualifiers,
    reliability: 1,
    reporterHash,
    receiptHash: hashReceiptToken(receiptToken),
    idempotencyKeyHash,
    reportedAt,
    expiresAt,
  });
  return { report: toPublicCommunityReport(report), receiptToken, deduplicated, replayed: false };
}

export type DeleteCommunityReportOutcome = "deleted" | "not_found" | "unauthorized";

/** Exclusão LGPD imediata: o agregado é recalculado na próxima leitura (agregação é sempre on-read). */
export async function deleteCommunityReport(
  id: string,
  receiptToken: string,
  store: CommunityReportsStore,
  reporterHashes?: string[],
): Promise<DeleteCommunityReportOutcome> {
  const candidateHash = hashReceiptToken(receiptToken);
  const storedHash = await store.getReceiptHash(id, reporterHashes);
  if (storedHash === null) {
    // Mantém trabalho equivalente ao caminho autorizado para não vazar existência por tempo.
    safeEqualHex(candidateHash, candidateHash);
    return "not_found";
  }
  if (!safeEqualHex(storedHash, candidateHash)) return "unauthorized";
  const deleted = await store.deleteById(id, storedHash);
  return deleted ? "deleted" : "not_found";
}

/** Exclusão LGPD em cascata para um colaborador (janelas atual e anterior da rotação HMAC). */
export async function deleteCommunityReportsForClient(
  clientFingerprint: string,
  secret: string,
  store: CommunityReportsStore,
  now: Date,
  rotationMs = COMMUNITY_REPORTER_ROTATION_MS,
): Promise<number> {
  if (!store.deleteByReporterHashes) throw new Error("Exclusão por autor indisponível.");
  return store.deleteByReporterHashes(communityReporterHashes(clientFingerprint, secret, now, rotationMs));
}

export function communityReporterHashes(clientFingerprint: string, secret: string, now: Date, rotationMs = COMMUNITY_REPORTER_ROTATION_MS) {
  const currentHash = computeReporterHash(clientFingerprint, secret, now, rotationMs);
  const previousHash = computeReporterHash(
    clientFingerprint,
    secret,
    new Date(now.getTime() - rotationMs),
    rotationMs,
  );
  return currentHash === previousHash ? [currentHash] : [currentHash, previousHash];
}

// ---------------------------------------------------------------------------
// Agregação pura: decaimento exponencial + consenso
// ---------------------------------------------------------------------------

export interface CommunityAggregationOptions {
  /** Baseline em dinheiro (BRL) para `cpmReference`; número fixo ou função por slot. */
  cashBaselineBrl?:
    | number
    | null
    | ((slot: { origin: string; destination: string; departDate: string; cabin: Cabin }) => number | null);
  bankFilter?: string;
  corroborationMinReports?: number;
  corroborationTolerance?: number;
}

export function communityReportWeight(
  report: Pick<StoredCommunityReport, "reliability" | "reportedAt" | "cabin">,
  now: Date,
): number {
  const ageHours = Math.max(0, (now.getTime() - Date.parse(report.reportedAt)) / HOUR_MS);
  if (ageHours >= communityTtlHours(report.cabin)) return 0;
  return report.reliability * Math.pow(2, -ageHours / communityHalfLifeHours(report.cabin));
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
}

function weightedMedian(entries: Array<{ value: number; weight: number }>): number {
  const sorted = [...entries].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, e) => sum + e.weight, 0);
  if (total <= 0) return median(sorted.map((e) => e.value));
  let acc = 0;
  for (const entry of sorted) {
    acc += entry.weight;
    if (acc >= total / 2) return entry.value;
  }
  return sorted[sorted.length - 1]?.value ?? 0;
}

function defaultProgramUrl(programId: string): string {
  return getAwardProgramMeta(programId)?.officialUrl ?? "https://travel-vision.vercel.app/explorar";
}

/**
 * Agrega relatos ativos em `AwardOfferV2[]` com evidência `community_report`.
 * - expira relatos > 24h (premium) / 48h (econômica) e aplica `weight = reliability * 2^(-age/halfLife)`;
 * - deduplica por colaborador (mantém o relato mais recente de cada `reporterHash` no slot);
 * - `corroborated` quando >= 3 colaboradores independentes estão a ±15% da mediana de milhas.
 */
export function aggregateCommunityReports(
  reports: readonly StoredCommunityReport[],
  now: Date,
  options: CommunityAggregationOptions = {},
): AwardOfferV2[] {
  const minReports = options.corroborationMinReports ?? COMMUNITY_CORROBORATION_MIN_REPORTS;
  const tolerance = options.corroborationTolerance ?? COMMUNITY_CORROBORATION_TOLERANCE;
  const nowMs = now.getTime();

  const slots = new Map<string, Map<string, StoredCommunityReport>>();
  for (const raw of reports) {
    const report = { ...raw, program: canonicalProgramId(raw.program) };
    if (Date.parse(report.expiresAt) <= nowMs) continue;
    if (communityReportWeight(report, now) <= 0) continue;
    const key = slotKey(report);
    const byReporter = slots.get(key) ?? new Map<string, StoredCommunityReport>();
    const previous = byReporter.get(report.reporterHash);
    if (!previous || previous.reportedAt < report.reportedAt) byReporter.set(report.reporterHash, report);
    slots.set(key, byReporter);
  }

  const items: AwardOfferV2[] = [];
  for (const [key, byReporter] of slots) {
    const group = [...byReporter.values()];
    const first = group[0];
    if (!first) continue;

    const rawMedian = median(group.map((r) => r.miles));
    const coherent = group.filter((r) => Math.abs(r.miles - rawMedian) <= rawMedian * tolerance);
    const basis = coherent.length ? coherent : group;
    const corroborated = coherent.length >= minReports;

    const weighted = basis.map((r) => ({ report: r, weight: communityReportWeight(r, now) }));
    const miles = Math.round(weightedMedian(weighted.map((w) => ({ value: w.report.miles, weight: w.weight }))));
    const basisMiles = basis.map((r) => r.miles);
    const milesMin = Math.min(...basisMiles);
    const milesMax = Math.max(...basisMiles);

    const taxEntries = weighted
      .filter((w) => w.report.taxesBrl !== null)
      .map((w) => ({ value: w.report.taxesBrl as number, weight: w.weight }));
    const taxesBrl = taxEntries.length ? round2(weightedMedian(taxEntries)) : null;

    const stopsValues = basis.map((r) => r.stops).filter((s): s is number => s !== null);
    const operatingCarriers = [
      ...new Set(basis.map((r) => r.operatingCarrier).filter((c): c is string => Boolean(c))),
    ].sort();
    const qualifiers = [...new Set(basis.flatMap((r) => r.qualifiers))].sort();
    const lastReportedAt = basis.reduce((max, r) => (r.reportedAt > max ? r.reportedAt : max), basis[0]!.reportedAt);
    const expiresAt = basis.reduce((max, r) => (r.expiresAt > max ? r.expiresAt : max), basis[0]!.expiresAt);

    const transferPaths = computeTransferPathsForMiles(first.program, miles, options.bankFilter);
    if (options.bankFilter && transferPaths.length === 0) continue;

    const slot = { origin: first.origin, destination: first.destination, departDate: first.departDate, cabin: first.cabin };
    const cashBaselineBrl =
      typeof options.cashBaselineBrl === "function"
        ? options.cashBaselineBrl(slot)
        : (options.cashBaselineBrl ?? null);
    const benchmarkBrl = benchmarkForProgram(first.program);
    const impliedCpmBrl =
      cashBaselineBrl !== null && cashBaselineBrl > 0 && taxesBrl !== null && cashBaselineBrl > taxesBrl
        ? round2((cashBaselineBrl - taxesBrl) / (miles / 1000))
        : null;

    const warnings = ["COMMUNITY_REPORT_UNVERIFIED"];
    if (!corroborated) warnings.push("COMMUNITY_REPORT_NOT_CORROBORATED");
    if (coherent.length === 0 && group.length > 1) {
      warnings.push("COMMUNITY_REPORT_DIVERGENT_VALUES");
    } else if (coherent.length > 0 && coherent.length < group.length) {
      warnings.push("COMMUNITY_REPORT_OUTLIERS_IGNORED");
    }
    if (taxesBrl === null) warnings.push("MISSING_AWARD_TAXES");
    for (const q of qualifiers) warnings.push(`COMMUNITY_QUALIFIER_${q.toUpperCase()}`);

    const reportCount = group.length;
    const meta = getAwardProgramMeta(first.program);
    items.push({
      id: `community:${key.replaceAll("|", ":")}`,
      origin: first.origin,
      destination: first.destination,
      departDate: first.departDate,
      cabin: first.cabin,
      program: first.program,
      programName: meta?.name ?? first.program,
      pricingModel: meta?.pricingModel ?? "dynamic",
      miles,
      milesRange: milesMin === milesMax ? null : { min: milesMin, max: milesMax },
      taxesBrl,
      operatingCarriers,
      stops: stopsValues.length ? Math.min(...stopsValues) : null,
      evidence: {
        level: "community_report",
        reportCount,
        corroborated,
        lastReportedAt,
        expiresAt,
        seatGuaranteed: false,
        labelPtBr: corroborated
          ? `Visto por ${coherent.length} viajantes · sem assento garantido`
          : `Relato da comunidade (${reportCount}) · não corroborado · sem assento garantido`,
      },
      transferPaths,
      cpmReference: {
        benchmarkBrl,
        estimatedMilesCostBrl: round2((miles / 1000) * benchmarkBrl),
        cashBaselineBrl: cashBaselineBrl !== null && cashBaselineBrl > 0 ? cashBaselineBrl : null,
        impliedCpmBrl: impliedCpmBrl !== null && impliedCpmBrl > 0 ? impliedCpmBrl : null,
        // Relato comunitário nunca sustenta veredito firme.
        verdict: null,
      },
      deepLink: defaultProgramUrl(first.program),
      warnings,
    });
  }

  return items.sort((a, b) => {
    const ac = a.evidence.level === "community_report" && a.evidence.corroborated ? 1 : 0;
    const bc = b.evidence.level === "community_report" && b.evidence.corroborated ? 1 : 0;
    if (ac !== bc) return bc - ac;
    return a.miles - b.miles || a.id.localeCompare(b.id);
  });
}

export interface ListCommunityAggregatesResult {
  activeReportCount: number;
  items: AwardOfferV2[];
}

export async function listCommunityAggregates(
  query: CommunityReportsQuery,
  ctx: { store: CommunityReportsStore; now: Date; options?: CommunityAggregationOptions },
): Promise<ListCommunityAggregatesResult> {
  const reports = await ctx.store.listActive(
    { origin: query.origin, destination: query.destination, cabin: query.cabin, departDate: query.departDate },
    ctx.now,
  );
  const items = aggregateCommunityReports(reports, ctx.now, ctx.options);
  const activeReportCount = items.reduce(
    (sum, item) => sum + (item.evidence.level === "community_report" ? item.evidence.reportCount : 0),
    0,
  );
  return { activeReportCount, items };
}
