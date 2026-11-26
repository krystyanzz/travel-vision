import { randomUUID } from "node:crypto";
import type { AlertPatch, AlertRuleDTO, ExploreQuery, ParsedAlertDraft } from "../contracts";
import { buildDedupeKey, notificationDecision, notificationScope } from "../alerts/dedupe";
import { alertRoutes, compareIds, compareRank, historyPoint, InactiveTelegramLink, matchesAlertRoute, matchesRoute, matchesSnapshot, selectFx,
  type AlertActivation, type FxObservation, type HistoryFilter, type HistorySample, type MonitoringRepository, type NotificationCandidate,
  type NotificationRecord, type RefreshCommit, type RouteClaim, type RouteFilters, type RouteInput, type RouteState,
  type SnapshotQuery, type SnapshotRecord, type SnapshotWrite, type TelegramLink, type TelegramLinkInput } from "./repository";

const clone = <T>(value: T): T => structuredClone(value);
const timestamp = (date: Date) => date.toISOString();
const civil = (date: Date) => timestamp(date).slice(0, 10);
const routeKey = (route: RouteInput) => [route.origin, route.destination, route.cabin].join("|");

function historyChanged(previous: HistorySample | undefined, next: HistorySample): boolean {
  if (!previous) return true;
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
  private readonly locks = new Map<string, { token: string; until: number }>();
  private readonly snapshots = new Map<string, { record: SnapshotRecord; active: boolean; lastHistory?: HistorySample }>();
  private readonly observations: HistorySample[] = [];
  private readonly exchange = new Map<string, FxObservation>();
  private readonly links = new Map<string, TelegramLink>();
  private readonly alerts = new Map<string, AlertRuleDTO>();
  private readonly notifications = new Map<string, { record: NotificationRecord; scope: string }>();

  private nextId() { return String(++this.sequence); }

  async ensureRoutes(inputs: RouteInput[], now: Date): Promise<RouteState[]> {
    return inputs.map(input => {
      const key = routeKey(input);
      const existing = this.routes.get(this.keyedRoutes.get(key) ?? "");
      if (existing) {
        if (input.departFrom && (!existing.departFrom || input.departFrom < existing.departFrom)) existing.departFrom = input.departFrom;
        if (input.departTo && (!existing.departTo || input.departTo > existing.departTo)) existing.departTo = input.departTo;
        existing.region ??= input.region;
        return clone(existing);
      }
      const id = this.nextId();
      const route: RouteState = {
        ...input, id, priority: 350, activeAlerts: 0, nextCashRefreshAt: timestamp(now), nextAwardRefreshAt: timestamp(now),
        nextCashDate: null, nextAwardDate: null, lastCashStatus: null, lastAwardStatus: null, lastCashFetchedAt: null,
        lastAwardFetchedAt: null, cashProviderId: null, awardProviderId: null, consecutiveFailures: 0, cashFailures: 0, awardFailures: 0,
      };
      this.routes.set(id, route);
      this.keyedRoutes.set(key, id);
      return clone(route);
    });
  }

  async prioritizeRoutes(inputs: RouteInput[], now: Date, mode: ExploreQuery["mode"], forAlert = false) {
    const routes = await this.ensureRoutes(inputs, now);
    let queued = false;
    for (const { id } of routes) {
      const route = this.routes.get(id)!;
      if (forAlert) route.priority = Math.max(route.priority, 650);
      const eligible = (status: string | null, observed: string | null, next: string) =>
        status !== "PROVIDER_ERROR" && status !== "NO_RESULTS"
        && Date.parse(next) > now.getTime() && (!observed || Date.parse(observed) <= now.getTime() - 900_000);
      if (this.locks.has(id)) continue;
      if (mode !== "award" && eligible(route.lastCashStatus, route.lastCashFetchedAt, route.nextCashRefreshAt)) {
        route.nextCashRefreshAt = timestamp(now);
        queued = true;
      }
      if (mode !== "cash" && eligible(route.lastAwardStatus, route.lastAwardFetchedAt, route.nextAwardRefreshAt)) {
        route.nextAwardRefreshAt = timestamp(now);
        queued = true;
      }
      queued ||= route.nextCashRefreshAt <= timestamp(now) || route.nextAwardRefreshAt <= timestamp(now);
    }
    return queued;
  }

  async routeStates(filters: RouteFilters) {
    return [...this.routes.values()].filter(route => matchesRoute(route, filters)).map(clone);
  }

  async claim(limit: number, _workerId: string, now: Date): Promise<RouteClaim[]> {
    const due = (route: RouteState) => [route.nextCashRefreshAt, route.nextAwardRefreshAt].sort()[0];
    return [...this.routes.values()]
      .filter(route => (this.locks.get(route.id)?.until ?? 0) <= now.getTime() && due(route) <= timestamp(now))
      .sort((a, b) => b.priority - a.priority || due(a).localeCompare(due(b)) || compareIds(a.id, b.id))
      .slice(0, limit).map(route => {
        const lockToken = randomUUID();
        this.locks.set(route.id, { token: lockToken, until: now.getTime() + 600_000 });
        const activeAlerts = [...this.alerts.values()].filter(alert => matchesAlertRoute(alert, route, civil(now))).length;
        return { ...clone(route), activeAlerts, lockToken };
      });
  }

  async finish(claim: RouteClaim, change: RefreshCommit, _now: Date): Promise<SnapshotRecord[] | null> {
    if (this.locks.get(claim.id)?.token !== claim.lockToken) return null;
    this.locks.delete(claim.id);
    const route = this.routes.get(claim.id)!;
    const { cash, award } = change.updates;
    if (cash) {
      route.lastCashStatus = cash.status;
      route.cashProviderId = cash.providerId;
      if (cash.status !== "PROVIDER_ERROR") route.lastCashFetchedAt = cash.fetchedAt;
      route.nextCashRefreshAt = cash.nextRefreshAt;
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
    }
    route.activeAlerts = claim.activeAlerts;
    route.consecutiveFailures = Math.max(route.cashFailures, route.awardFailures);
    if (change.policy) route.priority = Math.max(0, change.policy.priority - 50 * route.consecutiveFailures);
    for (const entry of this.snapshots.values()) {
      const { routeId, fare } = entry.record;
      if (routeId === claim.id && change.invalidate.some(scope => scope.kind === fare.kind
        && scope.providerId === fare.providerId && scope.departDate === fare.departDate && !fare.returnDate)) entry.active = false;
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
      .map(entry => entry.record).sort(compareRank).slice(0, query.limit + 1).map(clone);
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

  async createAlert(ownerId: string, draft: ParsedAlertDraft, now: Date, activation?: AlertActivation) {
    const link = activation ? this.links.get(ownerId) : this.ensureLink(ownerId);
    if (!link || (activation && (link.status !== "linked" || link.id !== activation.telegramLinkId))) {
      throw new InactiveTelegramLink();
    }
    const existing = activation && this.alerts.get(activation.publicId);
    if (existing) {
      if (existing.ownerId !== ownerId || existing.telegramLinkId !== link.id) throw new Error("Identificador de alerta indisponível.");
      return clone(existing);
    }
    const id = this.nextId();
    const rule: AlertRuleDTO = { ...clone(draft), id, publicId: activation?.publicId ?? randomUUID(), ownerId, telegramLinkId: link.id,
      lastTriggeredAt: null, createdAt: timestamp(now), updatedAt: timestamp(now) };
    this.alerts.set(rule.publicId, rule);
    if (draft.isActive) await this.prioritizeRoutes(alertRoutes(draft), now, draft.mode, true);
    return clone(rule);
  }

  async patchAlert(ownerId: string, publicId: string, patch: AlertPatch, now: Date) {
    const rule = this.alerts.get(publicId);
    if (!rule || rule.ownerId !== ownerId) return null;
    Object.assign(rule, clone(patch), { updatedAt: timestamp(now) });
    if (patch.isActive) await this.prioritizeRoutes(alertRoutes(rule), now, rule.mode, true);
    return clone(rule);
  }

  async deleteAlert(ownerId: string, publicId: string) {
    const rule = this.alerts.get(publicId);
    if (!rule || rule.ownerId !== ownerId) return false;
    this.alerts.delete(publicId);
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

  async reserveNotification(candidate: NotificationCandidate, now: Date) {
    const { ownerId, telegramLinkId, alertRuleId, price, dealScore } = candidate;
    const rule = [...this.alerts.values()].find(alert => alert.id === alertRuleId && alert.ownerId === ownerId && alert.isActive);
    const link = this.links.get(ownerId);
    if (!rule || link?.status !== "linked" || rule.telegramLinkId !== telegramLinkId || link.id !== telegramLinkId) return null;
    const scope = notificationScope(candidate);
    const sentToday = [...this.notifications.values()].filter(({ record }) => record.telegramLinkId === link.id
      && record.status !== "failed" && record.createdAt.slice(0, 10) === civil(now)).length;
    const previous = [...this.notifications.values()].reverse().find(entry => entry.scope === scope
      && entry.record.alertRuleId === rule.id && entry.record.status !== "failed")?.record;
    const reason = notificationDecision({ now, price, score: dealScore, sentToday, maxPerDay: link.maxAlertsPerDay,
      cooldownSeconds: rule.cooldownSeconds,
      previous: previous ? { createdAt: previous.createdAt, price: previous.price, score: previous.dealScore } : undefined });
    if (reason === "suppress") return null;
    const dedupeKey = buildDedupeKey({ ...candidate, ruleId: rule.id, score: dealScore, now, cooldownSeconds: rule.cooldownSeconds });
    if ([...this.notifications.values()].some(({ record }) => record.alertRuleId === rule.id && record.dedupeKey === dedupeKey)) return null;
    const record: NotificationRecord = { id: this.nextId(), ownerId, alertRuleId, telegramLinkId, fareSnapshotId: candidate.fareSnapshotId,
      cashBrl: candidate.cashBrl, miles: candidate.miles, taxesBrl: candidate.taxesBrl, cpmBrl: candidate.cpmBrl,
      price, dealScore, verdict: candidate.verdict, dedupeKey, reason, status: "queued", createdAt: timestamp(now) };
    this.notifications.set(record.id, { record, scope });
    rule.lastTriggeredAt = timestamp(now);
    return clone(record);
  }

  async markNotification(ownerId: string, id: string, status: "sent" | "failed", _now: Date) {
    const entry = this.notifications.get(id);
    if (!entry || entry.record.ownerId !== ownerId || entry.record.status !== "queued") return false;
    entry.record.status = status;
    return true;
  }

  async close() {}
}
