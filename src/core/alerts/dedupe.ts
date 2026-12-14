import { createHash } from "node:crypto";
import type { AlertRuleDTO, FxRates, NotificationPayload } from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import { expandProgramFilter } from "../db/repository";
import type { MonitoringRepository, NotificationCandidate, NotificationRecord, SnapshotRecord } from "../db/repository";

type NotificationReason = NotificationPayload["reason"];
export interface PreviousNotification { createdAt: string; price: number; score: number }
interface NotificationPolicy {
  now: Date;
  price: number;
  score: number;
  cooldownSeconds: number;
  maxPerDay: number;
  sentToday: number;
  previous?: PreviousNotification;
}

export function notificationDecision(input: NotificationPolicy): NotificationReason | "suppress" {
  const { now, price, score, cooldownSeconds, maxPerDay, sentToday, previous } = input;
  if (sentToday >= maxPerDay || !(price > 0)) return "suppress";
  if (!previous || now.getTime() - Date.parse(previous.createdAt) >= cooldownSeconds * 1000) return "new";
  return price <= previous.price * 0.9 || score >= previous.score + 10 ? "price_drop" : "suppress";
}

type Scope = Pick<NotificationCandidate, "routeId" | "departDate" | "kind" | "program" | "cabin">;
export function notificationScope(input: Scope): string {
  return [input.routeId, input.departDate, input.kind, input.program ?? "", input.cabin].join("|");
}
export function buildDedupeKey(input: Scope & { ruleId: string; price: number; score: number; now: Date; cooldownSeconds: number }): string {
  const priceBucket = Math.floor(Math.log(input.price) / Math.log(1.05));
  const scoreBucket = Math.floor(input.score / 10);
  const windowId = Math.floor(input.now.getTime() / (input.cooldownSeconds * 1000));
  return createHash("sha256").update([input.ruleId, notificationScope(input), priceBucket, scoreBucket, windowId].join("|")).digest("hex");
}

export function evaluateOffer(rule: AlertRuleDTO, snapshot: SnapshotRecord, fx: FxRates, now: Date): NotificationCandidate | null {
  const { fare, scoring, comparison, id, routeId } = snapshot;
  if (Date.parse(snapshot.expiresAt) <= now.getTime() || fare.departDate < now.toISOString().slice(0, 10) || !rule.isActive
    || !rule.originIatas.includes(fare.origin) || !rule.destinationIatas.includes(fare.destination)
    || !rule.cabins.includes(fare.cabin) || fare.departDate < rule.departFrom || fare.departDate > rule.departTo
    || (rule.mode !== "both" && rule.mode !== fare.kind) || (rule.directOnly && fare.stops !== 0)
    || (fare.seatsAvailable ?? 1) < rule.minSeats
    || (fare.kind === "award" && rule.programs.length > 0 && !expandProgramFilter(rule.programs).includes(fare.program))) return null;

  let current = scoring;
  if (fare.kind === "award" && rule.userCpmCostBrl != null) {
    current = new DealScoringEngine(() => now).evaluate({ fare, cash: comparison, fx,
      history: snapshot.historyStats, minRouteDurationMin: snapshot.minRouteDurationMin, userCpmCostBrl: rule.userCpmCostBrl });
  }
  const cashBrl = current.pricing.cashReferenceBrl ?? current.pricing.cashBrl ?? null;
  const miles = fare.kind === "award" ? fare.miles : null;
  const cpmBrl = current.cpm.achievedBrl;
  const { verdict } = current.cpm;
  const dealScore = current.dealScore.total;
  if (dealScore < rule.minDealScore || (rule.verdictFilter.length > 0 && !rule.verdictFilter.includes(verdict))
    || (fare.kind === "cash" && rule.maxCashBrl != null && (cashBrl === null || cashBrl > rule.maxCashBrl))
    || (fare.kind === "award" && rule.maxMiles != null && fare.miles > rule.maxMiles)
    || (fare.kind === "award" && rule.minCpmBrl != null && (cpmBrl === null || cpmBrl < rule.minCpmBrl))) return null;

  const price = miles ?? cashBrl;
  if (price === null || price <= 0) return null;
  return { ownerId: rule.ownerId, alertRuleId: rule.id, telegramLinkId: rule.telegramLinkId, fareSnapshotId: id,
    routeId, departDate: fare.departDate, kind: fare.kind, program: fare.kind === "award" ? fare.program : undefined,
    cabin: fare.cabin, cashBrl, miles, taxesBrl: current.pricing.taxesBrl ?? null, cpmBrl, price, dealScore, verdict };
}

export async function evaluateAlertsForSnapshots(snapshots: SnapshotRecord[], repository: MonitoringRepository,
  now = new Date(), onReserved?: (record: NotificationRecord) => Promise<void>, clock = () => now): Promise<NotificationRecord[]> {
  if (!snapshots.length) return [];
  const [rules, liveFx, mockFx] = await Promise.all([
    repository.matchingAlerts(snapshots), repository.latestFx(now, false), repository.latestFx(now, true),
  ]);
  const candidates = rules.flatMap(rule => snapshots.flatMap(snapshot => {
    const candidate = evaluateOffer(rule, snapshot, snapshot.fare.isSynthetic ? mockFx : liveFx, now);
    return candidate ? [candidate] : [];
  })).sort((a, b) => b.dealScore - a.dealScore || a.price - b.price);
  const payloads: NotificationRecord[] = [];
  for (const candidate of candidates) {
    const reserved = await repository.reserveNotification(candidate, clock());
    if (reserved) {
      payloads.push(reserved);
      await onReserved?.(reserved);
    }
  }
  return payloads;
}
