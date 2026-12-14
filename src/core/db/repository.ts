import type { AlertPatch, AlertRuleDTO, Cabin, ExploreQuery, FareKind, FxRates, HistoryStats, NormalizedCashFare,
  NormalizedFare, NotificationPayload, ParsedAlertDraft, PriceHistoryPoint, ProviderStatus, ScoringResult } from "../contracts";
import type { ProviderBudget } from "../providers/base";
import { DAY_MS } from "../cpm/engine";

export interface RouteInput {
  origin: string;
  destination: string;
  cabin: Cabin;
  region?: string;
  departFrom?: string;
  departTo?: string;
}
export interface RouteState extends RouteInput {
  id: string;
  priority: number;
  activeAlerts: number;
  nextCashRefreshAt: string;
  nextAwardRefreshAt: string;
  nextCashDate: string | null;
  nextAwardDate: string | null;
  lastCashStatus: ProviderStatus | null;
  lastAwardStatus: ProviderStatus | null;
  lastCashFetchedAt: string | null;
  lastAwardFetchedAt: string | null;
  cashProviderId: string | null;
  awardProviderId: string | null;
  consecutiveFailures: number;
  cashFailures: number;
  awardFailures: number;
}
export interface RouteClaim extends RouteState { lockToken: string }
export type RouteFilters = Pick<ExploreQuery, "origins" | "destinations" | "cabin" | "region" | "departFrom" | "departTo">;

export interface SnapshotWrite {
  routeId: string;
  fingerprint: string;
  fare: NormalizedFare;
  scoring: ScoringResult;
  comparison?: NormalizedCashFare;
  historyStats?: HistoryStats;
  minRouteDurationMin?: number;
  expiresAt: string;
}
export interface SnapshotRecord extends SnapshotWrite { id: string }
export interface HistorySample extends PriceHistoryPoint {
  routeId: string;
  kind: FareKind;
  program?: string;
  departDate: string;
  isSynthetic: boolean;
  seatsAvailable?: number;
}
export interface HistoryFilter {
  routeIds: string[];
  since: Date;
  until: Date;
  synthetic: boolean;
}
export interface SnapshotQuery extends ExploreQuery { synthetic: boolean; today: string; lookahead?: boolean }
export interface DailyCashQuery {
  origins: string[];
  destinations: string[];
  cabin: Cabin;
  departFrom: string;
  departTo: string;
  today: string;
  synthetic: boolean;
  directOnly?: boolean;
}
export interface DailyCashRow {
  departDate: string;
  cashBrl: number;
  stops: number | null;
  carrier: string | null;
  providerId: string;
  observedAt: string;
  fingerprint: string;
}
export interface ChannelUpdate {
  providerId: string;
  status: ProviderStatus;
  fetchedAt: string;
  nextRefreshAt: string;
  nextDate: string | null;
  consecutiveFailures: number;
  errorCode?: string;
  errorMessage?: string;
}
export interface EnsureRoutesOptions {
  /** Próxima coleta de milhas das rotas criadas nesta chamada (padrão: `now`). */
  deferAwardUntil?: Date;
}
export interface RefreshCommit {
  snapshots: SnapshotWrite[];
  updates: Partial<Record<FareKind, ChannelUpdate>>;
  invalidate: { kind: FareKind; providerId: string; departDate: string }[];
  /** Desativa ofertas antigas da mesma rota/canal/provedor no intervalo coletado ausentes numa coleta completa bem-sucedida. */
  replaceChannels?: { kind: FareKind; providerId: string; departFrom: string; departTo: string; keepFingerprints: string[] }[];
  history?: HistorySample[];
  policy?: { tier: number; priority: number; cash: number; award: number };
  /**
   * Adia a coleta periódica de milhas sem registrar status/provedor (nunca adianta: vale o maior entre o atual e este).
   * Usado pelo sweep de hubs para rotas de descoberta sem demanda nem alerta; um alerta novo volta a antecipar o canal.
   * Ignorado quando `updates.award` está presente. Avaliado de forma atômica no estado **atual** da rota: só adia se
   * ela segue sem alerta (`active_alerts_count = 0`, inclusive alertas criados após o claim), com milhas nunca
   * coletadas (`last_award_status IS NULL`) e fora do tier 0.
   */
  deferAwardUntil?: string;
}
export interface PruneOptions {
  historyRetentionDays?: number;
  inactiveSnapshotDays?: number;
  expiredGraceHours?: number;
}
export interface PruneSummary {
  deactivatedSnapshots: number;
  deletedInactiveSnapshots: number;
  deletedHistory: number;
}
export interface FxObservation {
  currency: string;
  buy: number;
  sell: number;
  quotedAt: string;
  bulletin: string;
  isSynthetic?: true;
}
export interface TelegramLinkInput {
  chatId: string;
  username?: string;
  consentAcceptedAt: string;
  maxAlertsPerDay?: number;
}
export interface TelegramLink {
  id: string;
  publicId: string;
  ownerId: string;
  status: "pending" | "linked" | "revoked";
  chatId: string | null;
  username: string | null;
  consentAcceptedAt: string | null;
  maxAlertsPerDay: number;
}
export interface AlertActivation { publicId: string; telegramLinkId: string }
export class InactiveTelegramLink extends Error {}
export class AlertLimitExceeded extends Error {}
export interface AlertPage { items: AlertRuleDTO[]; nextCursor: string | null }
export interface NotificationCandidate extends Omit<NotificationPayload, "reason" | "dedupeKey"> {
  routeId: string;
  departDate: string;
  kind: FareKind;
  program?: string;
  cabin: Cabin;
  cashBrl: number | null;
  miles: number | null;
  taxesBrl: number | null;
  cpmBrl: number | null;
}
export const MAX_NOTIFICATION_ATTEMPTS = 4;
export const NOTIFICATION_LEASE_MS = 120_000;
export interface NotificationDelivery {
  attempt: number;
  retryAt?: Date;
}
export interface NotificationRecord extends NotificationPayload, Pick<NotificationCandidate, "cashBrl" | "miles" | "taxesBrl" | "cpmBrl"> {
  id: string;
  status: "queued" | "sent" | "failed" | "suppressed";
  createdAt: string;
  attempt: number;
}

export interface MonitoringRepository {
  budget?: ProviderBudget;
  /**
   * Cria (ou reativa) rotas. `options.deferAwardUntil` só vale para rotas **novas**: o canal de milhas nasce adiado
   * até essa data em vez de vencido em `now` (rotas existentes/curadas nunca são alteradas por esta opção).
   */
  ensureRoutes(inputs: RouteInput[], now: Date, options?: EnsureRoutesOptions): Promise<RouteState[]>;
  prioritizeRoutes(ids: string[], now: Date, mode: ExploreQuery["mode"]): Promise<boolean>;
  routeStates(filters: RouteFilters): Promise<RouteState[]>;
  claim(limit: number, workerId: string, now: Date): Promise<RouteClaim[]>;
  /** Trava somente as rotas informadas (busca sob demanda), ignorando o agendamento, e pula rotas já travadas. */
  claimRoutes(ids: string[], workerId: string, now: Date): Promise<RouteClaim[]>;
  finish(claim: RouteClaim, update: RefreshCommit, now: Date): Promise<SnapshotRecord[] | null>;
  routeSnapshots(routeId: string): Promise<SnapshotRecord[]>;
  listSnapshots(query: SnapshotQuery): Promise<SnapshotRecord[]>;
  dailyLowestCash?(query: DailyCashQuery): Promise<DailyCashRow[]>;
  history(filter: HistoryFilter): Promise<HistorySample[]>;
  latestFx(now: Date, synthetic: boolean): Promise<FxRates>;
  storeFx(rates: FxObservation[]): Promise<void>;
  listAlerts(ownerId: string, limit: number, cursor?: string): Promise<AlertPage>;
  createAlert(ownerId: string, draft: ParsedAlertDraft, now: Date, activation?: AlertActivation): Promise<AlertRuleDTO>;
  patchAlert(ownerId: string, publicId: string, patch: AlertPatch, now: Date, linkId?: string): Promise<AlertRuleDTO | null>;
  deleteAlert(ownerId: string, publicId: string, linkId?: string): Promise<boolean>;
  getTelegramLink(ownerId: string): Promise<TelegramLink | null>;
  linkTelegram(ownerId: string, input: TelegramLinkInput): Promise<TelegramLink>;
  unlinkTelegram(ownerId: string): Promise<boolean>;
  matchingAlerts(snapshots: SnapshotRecord[]): Promise<AlertRuleDTO[]>;
  /** Lista snapshots ativos recentes elegíveis a alertas vinculados (usado pelo worker para cobrir gravações de outras instâncias). */
  recentSnapshotsForActiveAlerts?(since: Date, now: Date, limit?: number, afterId?: string): Promise<SnapshotRecord[]>;
  reserveNotification(candidate: NotificationCandidate, now: Date): Promise<NotificationRecord | null>;
  claimNotificationRetries(now: Date, limit: number): Promise<{ record: NotificationRecord; snapshot: SnapshotRecord }[]>;
  markNotification(ownerId: string, id: string, status: "sent" | "failed" | "suppressed", now: Date, delivery?: NotificationDelivery): Promise<boolean>;
  pruneStaleData?(now: Date, options?: PruneOptions): Promise<PruneSummary>;
  close(): Promise<void>;
}

export function alertRoutes(draft: ParsedAlertDraft): RouteInput[] {
  return draft.originIatas.flatMap(origin => draft.destinationIatas.filter(destination => destination !== origin)
    .flatMap(destination => draft.cabins.map(cabin => ({ origin, destination, cabin }))));
}

export function matchesRoute(input: RouteInput, filters: RouteFilters): boolean {
  return (!filters.origins || filters.origins.includes(input.origin))
    && (!filters.destinations || filters.destinations.includes(input.destination))
    && (!filters.cabin || input.cabin === filters.cabin)
    && (!filters.region || input.region === filters.region);
}

export function matchesAlertRoute(draft: ParsedAlertDraft, route: RouteInput, today: string): boolean {
  return draft.isActive && draft.departTo >= today && draft.originIatas.includes(route.origin)
    && draft.destinationIatas.includes(route.destination) && draft.cabins.includes(route.cabin);
}

export function compareRank(left: SnapshotRecord, right: SnapshotRecord): number {
  return right.scoring.dealScore.total - left.scoring.dealScore.total || compareIds(left.id, right.id);
}
export function compareIds(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a === b ? 0 : 1);
}
export function afterCursor(record: SnapshotRecord, cursor?: string): boolean {
  if (!cursor) return true;
  const [score, id] = cursor.split(":");
  return record.scoring.dealScore.total < Number(score)
    || (record.scoring.dealScore.total === Number(score) && compareIds(record.id, id) > 0);
}
const PROGRAM_GROUP_EXPANSIONS: Record<string, readonly string[]> = {
  avios: ["avios", "iberia", "british_airways", "qatar", "aerlingus"],
};

/** Expande grupos de programa (ex.: `avios` → Iberia, British Airways, Qatar e Aer Lingus) preservando o emissor real para exibição. */
export function expandProgramFilter(programs: readonly string[]): string[] {
  const expanded = new Set<string>();
  for (const program of programs) {
    const group = Object.hasOwn(PROGRAM_GROUP_EXPANSIONS, program) ? PROGRAM_GROUP_EXPANSIONS[program] : [program];
    for (const member of group) expanded.add(member);
  }
  return [...expanded];
}

export function matchesSnapshot(record: SnapshotRecord, query: SnapshotQuery): boolean {
  const { fare } = record;
  const allowedPrograms = query.programs ? expandProgramFilter(query.programs) : undefined;
  return fare.isSynthetic === query.synthetic && fare.departDate >= query.today && matchesRoute(fare, { ...query, region: undefined })
    && (!query.departFrom || fare.departDate >= query.departFrom) && (!query.departTo || fare.departDate <= query.departTo)
    && (query.mode === "both" || fare.kind === query.mode)
    && (fare.kind === "cash" || ((!allowedPrograms || allowedPrograms.includes(fare.program)) && (!query.maxMiles || fare.miles <= query.maxMiles)
      && (!query.minSeats || (fare.seatsAvailable ?? 0) >= query.minSeats)))
    && (!query.directOnly || fare.stops === 0) && matchesScore(record, query)
    && afterCursor(record, query.cursor);
}
export function matchesScore(record: SnapshotRecord, query: ExploreQuery) {
  return (query.minDealScore === undefined || record.scoring.dealScore.total >= query.minDealScore)
    && (!query.verdict || record.scoring.cpm.verdict === query.verdict);
}

export function historyPoint(record: SnapshotWrite): HistorySample {
  const { fare, scoring, routeId } = record;
  return { routeId, kind: fare.kind, departDate: fare.departDate, isSynthetic: fare.isSynthetic,
    program: fare.kind === "award" ? fare.program : undefined,
    observedAt: fare.observedAt, cashBrl: scoring.pricing.cashBrl ?? null, miles: scoring.pricing.miles ?? null,
    taxesBrl: scoring.pricing.taxesBrl ?? null, dealScore: scoring.dealScore.total, seatsAvailable: fare.seatsAvailable };
}

export function selectFx(rates: FxObservation[], now: Date, synthetic: boolean): FxRates {
  const end = now.toISOString();
  const start = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const ordered = rates.filter(rate => Boolean(rate.isSynthetic) === synthetic && rate.quotedAt >= start && rate.quotedAt <= end)
    .sort((a, b) => Number(b.bulletin === "Fechamento") - Number(a.bulletin === "Fechamento") || b.quotedAt.localeCompare(a.quotedAt));
  const latest = new Map<string, FxObservation>();
  for (const rate of ordered) if (!latest.has(rate.currency)) latest.set(rate.currency, rate);
  return Object.fromEntries([...latest].map(([currency, rate]) => [currency, {
    sell: rate.sell, quotedAt: rate.quotedAt, sourceId: "bcb-ptax" as const, ...(rate.isSynthetic ? { isSynthetic: true as const } : {}),
  }]));
}
