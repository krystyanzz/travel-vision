import { randomUUID } from "node:crypto";
import { MAX_ACTIVE_ALERTS, withinAlertRouteLimit, type AlertPatch, type AlertRuleDTO, type ExploreQuery, type ParsedAlertDraft } from "../contracts";
import { buildDedupeKey, notificationDecision, notificationScope } from "../alerts/dedupe";
import { AlertLimitExceeded, MAX_NOTIFICATION_ATTEMPTS, NOTIFICATION_LEASE_MS, alertRoutes, compareIds, compareRank, historyPoint, InactiveTelegramLink, matchesAlertRoute, matchesRoute, matchesSnapshot, selectFx,
  type AlertActivation, type DailyCashQuery, type DailyCashRow, type EnsureRoutesOptions, type FxObservation, type HistoryFilter, type HistorySample, type MonitoringRepository, type NotificationCandidate, type NotificationDelivery,
  type NotificationRecord, type PruneOptions, type PruneSummary, type RefreshCommit, type RouteClaim, type RouteFilters, type RouteInput, type RouteState,
  type SnapshotQuery, type SnapshotRecord, type SnapshotWrite, type TelegramLink, type TelegramLinkInput } from "./repository";

const clone = <T>(value: T): T => structuredClone(value);
const timestamp = (date: Date) => date.toISOString();
const civil = (date: Date) => timestamp(date).slice(0, 10);
const routeKey = (route: RouteInput) => [route.origin, route.destination, route.cabin].join("|");

function historyChanged(previous: HistorySample | undefined, next: HistorySample): boolean {
  if (!previous) return true;
  if (next.observedAt.slice(0, 10) > previous.observedAt.slice(0, 10)) return true;
  function changed(before: number | null, after: number | null) {
    return before === null || after === null ? before !== after
      : before !== after && Math.abs(after - before) >= Math.abs(before) * 0.03;
  }
  return changed(previous.cashBrl, next.cashBrl) || changed(previous.miles, next.miles)
    || changed(previous.taxesBrl, next.taxesBrl) || previous.seatsAvailable !== next.seatsAvailable;
}

export class MemoryMonitoringRepository implements MonitoringRepository {
  private sequence = 0;
  private readonly routes = new Map<string, RouteState>();
  private readonly keyedRoutes = new Map<string, string>();
  private readonly searchHits = new Map<string, { count: number; since: number }>();
  /** Espelho da coluna `routes.tier` (padrão 2; `0` = rota quente fixada pelo worker). */
  private readonly tiers = new Map<string, number>();
  private readonly locks = new Map<string, { token: string; until: number }>();
  private readonly snapshots = new Map<string, { record: SnapshotRecord; active: boolean; lastHistory?: HistorySample }>();
  private readonly observations: HistorySample[] = [];
  private readonly exchange = new Map<string, FxObservation>();
  private readonly links = new Map<string, TelegramLink>();
  private readonly alerts = new Map<string, AlertRuleDTO>();
  private readonly notifications = new Map<string, { record: NotificationRecord; scope: string; nextAttemptAt?: number }>();

  private nextId() { return String(++this.sequence); }

  async ensureRoutes(inputs: RouteInput[], now: Date, options?: EnsureRoutesOptions): Promise<RouteState[]> {
    return inputs.map(input => {
      const key = routeKey(input);
      const existing = this.routes.get(this.keyedRoutes.get(key) ?? "");
      if (existing) {
        existing.region ??= input.region;
        return clone(existing);
      }
      const id = this.nextId();
      const route: RouteState = {
        origin: input.origin, destination: input.destination, cabin: input.cabin, region: input.region, id, priority: 350, activeAlerts: 0, nextCashRefreshAt: timestamp(now),
        nextAwardRefreshAt: timestamp(options?.deferAwardUntil ?? now), nextCashDate: null, nextAwardDate: null, lastCashStatus: null, lastAwardStatus: null, lastCashFetchedAt: null,
        lastAwardFetchedAt: null, cashProviderId: null, awardProviderId: null, consecutiveFailures: 0, cashFailures: 0, awardFailures: 0,
      };
      this.routes.set(id, route);
      this.keyedRoutes.set(key, id);
      return clone(route);
    });
  }

  private demand(id: string, now: Date) {
    const hits = this.searchHits.get(id);
    return hits && now.getTime() - hits.since < 86_400_000 ? hits.count : 0;
  }

  async prioritizeRoutes(ids: string[], now: Date, mode: ExploreQuery["mode"]) {
    let queued = false;
    for (const id of new Set(ids)) {
      const route = this.routes.get(id);
      if (!route) continue;
      const count = this.demand(id, now);
      this.searchHits.set(id, { count: count + 1, since: count ? this.searchHits.get(id)!.since : now.getTime() });
      if ((this.locks.get(id)?.until ?? 0) > now.getTime()) continue;
      queued ||= (mode !== "award" && route.nextCashRefreshAt <= timestamp(now))
        || (mode !== "cash" && route.nextAwardRefreshAt <= timestamp(now));
    }
    return queued;
  }

  private updateAlertWindows(draft: ParsedAlertDraft) {
    for (const input of alertRoutes(draft)) {
      const route = this.routes.get(this.keyedRoutes.get(routeKey(input)) ?? "");
      if (!route) continue;
      const active = [...this.alerts.values()].filter(rule => matchesAlertRoute(rule, route, "0001-01-01"));
      route.departFrom = active.map(rule => rule.departFrom).sort()[0];
      route.departTo = active.map(rule => rule.departTo).sort().at(-1);
    }
  }

  /** Equivalente ao `scheduleAlert` SQL: marca a rota mesmo travada (o `finish()` concorrente deixa de adiar milhas). */
  private async scheduleAlert(draft: ParsedAlertDraft, now: Date) {
    const routes = await this.ensureRoutes(alertRoutes(draft), now);
    for (const { id } of routes) {
      const route = this.routes.get(id)!;
      route.activeAlerts += 1;
      const eligible = (status: string | null, observed: string | null) =>
        status !== "PROVIDER_ERROR" && status !== "NO_RESULTS"
        && (!observed || Date.parse(observed) <= now.getTime() - 900_000);
      const free = (this.locks.get(id)?.until ?? 0) <= now.getTime();
      if ((free || route.lastAwardStatus === null) && draft.mode !== "cash" && route.nextAwardRefreshAt > timestamp(now)
        && eligible(route.lastAwardStatus, route.lastAwardFetchedAt))
        route.nextAwardRefreshAt = timestamp(now);
      if (!free) continue;
      route.priority = Math.max(route.priority, 650);
      this.tiers.set(id, Math.min(this.tiers.get(id) ?? 2, 1));
      if (draft.mode !== "award" && route.nextCashRefreshAt > timestamp(now) && eligible(route.lastCashStatus, route.lastCashFetchedAt))
        route.nextCashRefreshAt = timestamp(now);
    }
    this.updateAlertWindows(draft);
  }

  async routeStates(filters: RouteFilters) {
    return [...this.routes.values()].filter(route => matchesRoute(route, filters)).map(clone);
  }

  async claim(limit: number, _workerId: string, now: Date): Promise<RouteClaim[]> {
    const due = (route: RouteState) => [route.nextCashRefreshAt, route.nextAwardRefreshAt].sort()[0];
    return [...this.routes.values()]
      .filter(route => (this.locks.get(route.id)?.until ?? 0) <= now.getTime() && due(route) <= timestamp(now))
      .sort((a, b) => b.priority - a.priority || this.demand(b.id, now) - this.demand(a.id, now) || due(a).localeCompare(due(b)) || compareIds(a.id, b.id))
      .slice(0, limit).map(route => this.lock(route, now));
  }

  async claimRoutes(ids: string[], _workerId: string, now: Date): Promise<RouteClaim[]> {
    return [...new Set(ids)].map(id => this.routes.get(id))
      .filter((route): route is RouteState => !!route && (this.locks.get(route.id)?.until ?? 0) <= now.getTime())
      .sort((a, b) => compareIds(a.id, b.id)).map(route => this.lock(route, now));
  }

  private lock(route: RouteState, now: Date): RouteClaim {
    const lockToken = randomUUID();
    this.locks.set(route.id, { token: lockToken, until: now.getTime() + 600_000 });
    const activeAlerts = [...this.alerts.values()].filter(alert => matchesAlertRoute(alert, route, civil(now))).length;
    return { ...clone(route), activeAlerts, lockToken };
  }

  async finish(claim: RouteClaim, change: RefreshCommit, now: Date): Promise<SnapshotRecord[] | null> {
    const lock = this.locks.get(claim.id);
    if (lock?.token !== claim.lockToken || lock.until <= now.getTime()) return null;
    this.locks.delete(claim.id);
    const route = this.routes.get(claim.id)!;
    const { cash, award } = change.updates;
    if (cash) {
      route.lastCashStatus = cash.status;
      route.cashProviderId = cash.providerId;
      if (cash.status !== "PROVIDER_ERROR") route.lastCashFetchedAt = cash.fetchedAt;
      route.nextCashRefreshAt =
        route.activeAlerts > claim.activeAlerts && route.nextCashRefreshAt < cash.nextRefreshAt
          ? route.nextCashRefreshAt
          : cash.nextRefreshAt;
      route.nextCashDate = cash.nextDate;
      route.cashFailures = cash.consecutiveFailures;
    }
    if (award) {
      route.lastAwardStatus = award.status;
      route.awardProviderId = award.providerId;
      if (award.status !== "PROVIDER_ERROR") route.lastAwardFetchedAt = award.fetchedAt;
      route.nextAwardRefreshAt = award.nextRefreshAt;
      route.nextAwardDate = award.nextDate;
      route.awardFailures = award.consecutiveFailures;
    } else if (change.deferAwardUntil && route.activeAlerts === 0 && route.lastAwardStatus === null
      && (this.tiers.get(claim.id) ?? 2) > 0 && change.deferAwardUntil > route.nextAwardRefreshAt) {
      // Mesmo critério atômico do SQL: decide pelo estado atual da rota, não pelo snapshot do claim.
      route.nextAwardRefreshAt = change.deferAwardUntil;
    }
    route.activeAlerts = Math.max(route.activeAlerts, claim.activeAlerts);
    route.consecutiveFailures = Math.max(route.cashFailures, route.awardFailures);
    if (change.policy) {
      route.priority = Math.max(0, change.policy.priority - 50 * route.consecutiveFailures);
      this.tiers.set(claim.id, change.policy.tier);
    }
    for (const entry of this.snapshots.values()) {
      const { routeId, fare, fingerprint } = entry.record;
      if (routeId !== claim.id) continue;
      if (change.invalidate.some(scope => scope.kind === fare.kind
        && scope.providerId === fare.providerId && scope.departDate === fare.departDate && !fare.returnDate)) {
        entry.active = false;
      }
      if (change.replaceChannels?.some(scope => scope.kind === fare.kind
        && scope.providerId === fare.providerId
        && fare.departDate >= scope.departFrom && fare.departDate <= scope.departTo
        && !scope.keepFingerprints.includes(fingerprint))) {
        entry.active = false;
      }
    }
    this.observations.push(...(change.history ?? []).map(clone));
    return change.snapshots.map(write => this.writeSnapshot(write));
  }

  private writeSnapshot(write: SnapshotWrite): SnapshotRecord {
    const previous = this.snapshots.get(write.fingerprint);
    if (previous && previous.record.fare.observedAt > write.fare.observedAt) return clone(previous.record);
    const record = { ...clone(write), id: previous?.record.id ?? this.nextId() };
    const point = historyPoint(record);
    let lastHistory = previous?.lastHistory;
    if (historyChanged(lastHistory, point)) {
      this.observations.push(point);
      lastHistory = point;
    }
    this.snapshots.set(write.fingerprint, { record, active: true, lastHistory });
    return clone(record);
  }

  async routeSnapshots(routeId: string) {
    return [...this.snapshots.values()].filter(entry => entry.active && entry.record.routeId === routeId).map(entry => clone(entry.record));
  }

  async listSnapshots(query: SnapshotQuery) {
    return [...this.snapshots.values()].filter(({ record, active }) => active && matchesSnapshot(record, query)
      && (!query.region || this.routes.get(record.routeId)?.region === query.region))
      .map(entry => entry.record).sort(compareRank).slice(0, query.limit + (query.lookahead === false ? 0 : 1)).map(clone);
  }

  async dailyLowestCash(query: DailyCashQuery): Promise<DailyCashRow[]> {
    const byDate = new Map<string, DailyCashRow>();
    for (const { record, active } of this.snapshots.values()) {
      if (!active) continue;
      const { fare } = record;
      if (fare.kind !== "cash" || fare.returnDate) continue;
      if (fare.isSynthetic !== query.synthetic || fare.cabin !== query.cabin) continue;
      if (!query.origins.includes(fare.origin) || !query.destinations.includes(fare.destination)) continue;
      if (fare.departDate < query.today || fare.departDate < query.departFrom || fare.departDate > query.departTo) continue;
      if (query.directOnly && fare.stops !== 0) continue;
      const cashBrl = record.scoring.pricing.cashBrl;
      if (cashBrl == null || cashBrl <= 0) continue;
      const prev = byDate.get(fare.departDate);
      if (!prev || cashBrl < prev.cashBrl || (cashBrl === prev.cashBrl && fare.observedAt > prev.observedAt)) {
        byDate.set(fare.departDate, {
          departDate: fare.departDate,
          cashBrl,
          stops: fare.stops ?? null,
          carrier: fare.operatingCarriers[0] ?? null,
          providerId: fare.providerId,
          observedAt: fare.observedAt,
          fingerprint: record.fingerprint,
        });
      }
    }
    return [...byDate.values()].sort((a, b) => a.departDate.localeCompare(b.departDate));
  }

  async history(filter: HistoryFilter) {
    const routes = new Set(filter.routeIds);
    return this.observations.filter(row => routes.has(row.routeId) && row.isSynthetic === filter.synthetic
      && row.observedAt >= timestamp(filter.since) && row.observedAt <= timestamp(filter.until)).map(clone);
  }

  async latestFx(now: Date, synthetic: boolean) {
    return selectFx([...this.exchange.values()], now, synthetic);
  }

  async storeFx(rates: FxObservation[]) {
    for (const rate of rates) this.exchange.set([rate.currency, rate.quotedAt, rate.bulletin, Boolean(rate.isSynthetic)].join("|"), clone(rate));
  }

  async listAlerts(ownerId: string, limit: number, cursor?: string) {
    const items = [...this.alerts.values()].filter(rule => rule.ownerId === ownerId && (!cursor || compareIds(rule.id, cursor) > 0))
      .sort((a, b) => compareIds(a.id, b.id)).slice(0, limit + 1);
    const hasMore = items.length > limit;
    if (hasMore) items.pop();
    return { items: items.map(clone), nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  private ensureLink(ownerId: string) {
    const link = this.links.get(ownerId) ?? { id: this.nextId(), publicId: randomUUID(), ownerId, status: "pending",
      chatId: null, username: null, consentAcceptedAt: null, maxAlertsPerDay: 10 } satisfies TelegramLink;
    this.links.set(ownerId, link);
    return link;
  }

  private assertAlertCapacity(ownerId: string) {
    if ([...this.alerts.values()].filter(rule => rule.ownerId === ownerId && rule.isActive).length >= MAX_ACTIVE_ALERTS)
      throw new AlertLimitExceeded("Você pode manter até 10 alertas ativos.");
  }

  async createAlert(ownerId: string, draft: ParsedAlertDraft, now: Date, activation?: AlertActivation) {
    if (!withinAlertRouteLimit(draft)) throw new AlertLimitExceeded("Use até 20 pares de aeroportos por alerta.");
    const link = activation ? this.links.get(ownerId) : this.ensureLink(ownerId);
    if (!link || (activation && (link.status !== "linked" || link.id !== activation.telegramLinkId))) {
      throw new InactiveTelegramLink();
    }
    const existing = activation && this.alerts.get(activation.publicId);
    if (existing) {
      if (existing.ownerId !== ownerId || existing.telegramLinkId !== link.id) throw new Error("Identificador de alerta indisponível.");
      return clone(existing);
    }
    if (draft.isActive) this.assertAlertCapacity(ownerId);
    const id = this.nextId();
    const rule: AlertRuleDTO = { ...clone(draft), id, publicId: activation?.publicId ?? randomUUID(), ownerId, telegramLinkId: link.id,
      lastTriggeredAt: null, createdAt: timestamp(now), updatedAt: timestamp(now) };
    this.alerts.set(rule.publicId, rule);
    if (draft.isActive) await this.scheduleAlert(draft, now);
    return clone(rule);
  }

  async patchAlert(ownerId: string, publicId: string, patch: AlertPatch, now: Date, linkId?: string) {
    const rule = this.alerts.get(publicId);
    if (!rule || rule.ownerId !== ownerId || (linkId && (rule.telegramLinkId !== linkId
      || this.links.get(ownerId)?.status !== "linked"))) return null;
    if (patch.isActive && !rule.isActive) this.assertAlertCapacity(ownerId);
    Object.assign(rule, clone(patch), { updatedAt: timestamp(now) });
    if (patch.isActive) await this.scheduleAlert(rule, now);
    else if (patch.isActive === false) this.updateAlertWindows(rule);
    return clone(rule);
  }

  async deleteAlert(ownerId: string, publicId: string, linkId?: string) {
    const rule = this.alerts.get(publicId);
    if (!rule || rule.ownerId !== ownerId || (linkId && (rule.telegramLinkId !== linkId
      || this.links.get(ownerId)?.status !== "linked"))) return false;
    this.alerts.delete(publicId);
    this.updateAlertWindows(rule);
    for (const [id, entry] of this.notifications) if (entry.record.alertRuleId === rule.id) this.notifications.delete(id);
    return true;
  }

  async getTelegramLink(ownerId: string) {
    const link = this.links.get(ownerId);
    return link ? clone(link) : null;
  }

  findTelegramChat(chatId: string): TelegramLink | null {
    const matches = [...this.links.values()].filter(link => link.chatId === chatId);
    const link = matches.find(link => link.status === "linked") ?? matches[0];
    return link ? clone(link) : null;
  }

  revokeTelegram(ownerId: string, linkId: string, chatId: string) {
    const link = this.links.get(ownerId);
    if (link?.id === linkId && link.chatId === chatId && link.status === "linked") link.status = "revoked";
  }

  async linkTelegram(ownerId: string, input: TelegramLinkInput) {
    if ([...this.links.values()].some(link => link.ownerId !== ownerId && link.chatId === input.chatId)) {
      throw new Error("Chat do Telegram já vinculado.");
    }
    const link = this.ensureLink(ownerId);
    if (link.chatId && link.chatId !== input.chatId) throw new InactiveTelegramLink();
    Object.assign(link, { status: "linked", chatId: input.chatId, username: input.username ?? null,
      consentAcceptedAt: input.consentAcceptedAt, maxAlertsPerDay: input.maxAlertsPerDay ?? link.maxAlertsPerDay });
    return clone(link);
  }

  async unlinkTelegram(ownerId: string) {
    if (!this.links.delete(ownerId)) return false;
    for (const rule of [...this.alerts.values()]) if (rule.ownerId === ownerId) await this.deleteAlert(ownerId, rule.publicId);
    return true;
  }

  async matchingAlerts(records: SnapshotRecord[]) {
    return [...this.alerts.values()].filter(rule => this.links.get(rule.ownerId)?.status === "linked"
      && records.some(({ fare }) => matchesAlertRoute(rule, fare, fare.departDate) && rule.departFrom <= fare.departDate)).map(clone);
  }

  async recentSnapshotsForActiveAlerts(since: Date, now: Date, limit = 200, afterId = "0"): Promise<SnapshotRecord[]> {
    const activeRules = [...this.alerts.values()].filter(
      rule => rule.isActive && this.links.get(rule.ownerId)?.status === "linked" && rule.departTo >= civil(now),
    );
    if (!activeRules.length) return [];
    const sinceMs = since.getTime();
    const nowMs = now.getTime();
    return [...this.snapshots.values()]
      .filter(entry => {
        if (!entry.active) return false;
        if (compareIds(entry.record.id, afterId) <= 0 || Date.parse(entry.record.expiresAt) <= nowMs) return false;
        if (Date.parse(entry.record.fare.observedAt) < sinceMs) return false;
        const { fare } = entry.record;
        return activeRules.some(rule => matchesAlertRoute(rule, fare, fare.departDate) && rule.departFrom <= fare.departDate);
      })
      .sort((a, b) => compareIds(a.record.id, b.record.id))
      .slice(0, limit)
      .map(entry => clone(entry.record));
  }

  async reserveNotification(candidate: NotificationCandidate, now: Date) {
    const { ownerId, telegramLinkId, alertRuleId, price, dealScore } = candidate;
    const rule = [...this.alerts.values()].find(alert => alert.id === alertRuleId && alert.ownerId === ownerId && alert.isActive);
    const link = this.links.get(ownerId);
    if (!rule || link?.status !== "linked" || rule.telegramLinkId !== telegramLinkId || link.id !== telegramLinkId) return null;
    const scope = notificationScope(candidate);
    const sentToday = [...this.notifications.values()].filter(({ record }) => record.telegramLinkId === link.id
      && (record.status === "queued" || record.status === "sent") && record.createdAt.slice(0, 10) === civil(now)).length;
    const previous = [...this.notifications.values()].reverse().find(entry => entry.scope === scope
      && entry.record.alertRuleId === rule.id && (entry.record.status === "queued" || entry.record.status === "sent"))?.record;
    const reason = notificationDecision({ now, price, score: dealScore, sentToday, maxPerDay: link.maxAlertsPerDay,
      cooldownSeconds: rule.cooldownSeconds,
      previous: previous ? { createdAt: previous.createdAt, price: previous.price, score: previous.dealScore } : undefined });
    if (reason === "suppress") return null;
    const dedupeKey = buildDedupeKey({ ...candidate, ruleId: rule.id, score: dealScore, now, cooldownSeconds: rule.cooldownSeconds });
    if ([...this.notifications.values()].some(({ record }) => record.alertRuleId === rule.id && record.dedupeKey === dedupeKey)) return null;
    const record: NotificationRecord = { id: this.nextId(), ownerId, alertRuleId, telegramLinkId, fareSnapshotId: candidate.fareSnapshotId,
      cashBrl: candidate.cashBrl, miles: candidate.miles, taxesBrl: candidate.taxesBrl, cpmBrl: candidate.cpmBrl,
      price, dealScore, verdict: candidate.verdict, dedupeKey, reason, status: "queued", createdAt: timestamp(now), attempt: 1 };
    this.notifications.set(record.id, { record, scope, nextAttemptAt: now.getTime() + NOTIFICATION_LEASE_MS });
    rule.lastTriggeredAt = timestamp(now);
    return clone(record);
  }

  async claimNotificationRetries(now: Date, limit: number) {
    const dueAt = (entry: { nextAttemptAt?: number; record: NotificationRecord }) =>
      entry.nextAttemptAt ?? Date.parse(entry.record.createdAt) + NOTIFICATION_LEASE_MS;
    const due = [...this.notifications.values()].filter(entry => entry.record.status === "queued"
      && dueAt(entry) <= now.getTime())
      .sort((a, b) => dueAt(a) - dueAt(b) || compareIds(a.record.id, b.record.id));
    const result: { record: NotificationRecord; snapshot: SnapshotRecord }[] = [];
    for (const entry of due) {
      const { record } = entry;
      const rule = [...this.alerts.values()].find(rule => rule.id === record.alertRuleId);
      const snapshot = [...this.snapshots.values()].find(row => row.active && row.record.id === record.fareSnapshotId)?.record;
      const link = this.links.get(record.ownerId);
      if (!rule?.isActive || !snapshot || Date.parse(snapshot.expiresAt) <= now.getTime()
        || link?.id !== record.telegramLinkId || link.status !== "linked" || record.attempt >= MAX_NOTIFICATION_ATTEMPTS) {
        record.status = record.attempt >= MAX_NOTIFICATION_ATTEMPTS ? "failed" : "suppressed";
        entry.nextAttemptAt = undefined;
        continue;
      }
      record.attempt++;
      entry.nextAttemptAt = now.getTime() + NOTIFICATION_LEASE_MS;
      result.push({ record: clone(record), snapshot: clone(snapshot) });
      if (result.length >= limit) break;
    }
    return result;
  }

  async markNotification(ownerId: string, id: string, status: "sent" | "failed" | "suppressed", _now: Date, delivery?: NotificationDelivery) {
    const entry = this.notifications.get(id);
    if (!entry || entry.record.ownerId !== ownerId || entry.record.status !== "queued"
      || (delivery && entry.record.attempt !== delivery.attempt)) return false;
    const retryAt = status === "failed" && entry.record.attempt < MAX_NOTIFICATION_ATTEMPTS ? delivery?.retryAt : undefined;
    entry.record.status = retryAt ? "queued" : status;
    entry.nextAttemptAt = retryAt?.getTime();
    return true;
  }

  async pruneStaleData(now: Date, options: PruneOptions = {}): Promise<PruneSummary> {
    const historyRetentionDays = Math.max(1, options.historyRetentionDays ?? 90);
    const inactiveSnapshotDays = Math.max(1, options.inactiveSnapshotDays ?? 7);
    const expiredGraceHours = Math.max(1, options.expiredGraceHours ?? 24);
    const today = civil(now);
    const expiredCutoff = new Date(now.getTime() - expiredGraceHours * 3600_000).toISOString();
    const inactiveCutoff = new Date(now.getTime() - inactiveSnapshotDays * 86_400_000).toISOString();
    const historyCutoff = new Date(now.getTime() - historyRetentionDays * 86_400_000).toISOString();
    let deactivatedSnapshots = 0;
    let deletedInactiveSnapshots = 0;
    for (const [key, entry] of this.snapshots) {
      if (entry.active && (entry.record.fare.departDate < today || entry.record.expiresAt <= expiredCutoff)) {
        entry.active = false;
        deactivatedSnapshots++;
      }
      if (!entry.active && entry.record.expiresAt < inactiveCutoff) {
        this.snapshots.delete(key);
        deletedInactiveSnapshots++;
      }
    }
    let deletedHistory = 0;
    for (let i = this.observations.length - 1; i >= 0; i--) {
      if (this.observations[i].observedAt < historyCutoff) {
        this.observations.splice(i, 1);
        deletedHistory++;
      }
    }
    return { deactivatedSnapshots, deletedInactiveSnapshots, deletedHistory };
  }

  async close() {}
}
