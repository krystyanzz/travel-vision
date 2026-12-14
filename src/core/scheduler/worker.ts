import { randomUUID } from "node:crypto";
import { dedupeFaresByFingerprint, offerFingerprint } from "../db/fingerprint";
import type { FareKind, FxRates, NormalizedCashFare, NormalizedFare, ProviderFetchResult, ProviderQuery } from "../contracts";
import { DAY_MS, DealScoringEngine, convertToBrl, equivalentCash, round2 } from "../cpm/engine";
import type { ChannelUpdate, HistorySample, MonitoringRepository, RefreshCommit, RouteClaim, SnapshotRecord, SnapshotWrite } from "../db/repository";
import type { BaseAwardProvider, BaseCashProvider } from "../providers/base";
import { assertCompliance, providerFailure } from "../providers/base";
import { historyStats } from "./history";
import { refreshDelay, refreshPolicy } from "./ttl";

interface WorkerOptions {
  now?: () => Date;
  workerId?: string;
  batchSize?: number;
  concurrency?: number;
  horizonDays?: number;
  datesPerRun?: number;
  dateStepDays?: number;
  monthsPerRun?: number;
  monthlyCashTtlSeconds?: number;
  seedMockHistory?: boolean;
  onSnapshotsUpserted?: (snapshots: SnapshotRecord[]) => Promise<void>;
}

interface MonthlyCashCapableProvider {
  fetchMonthFares: (
    origin: string,
    destination: string,
    month: string,
    tier?: number,
  ) => Promise<ProviderFetchResult<NormalizedCashFare>>;
}

function monthsInWindow(from: string, to: string): string[] {
  const out: string[] = [];
  let [year, month] = from.slice(0, 7).split("-").map(Number);
  const end = to.slice(0, 7);
  while (out.length < 24) {
    const label = `${year}-${String(month).padStart(2, "0")}`;
    if (label > end) break;
    out.push(label);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

function monthBounds(month: string, from: string, to: string): { departFrom: string; departTo: string } {
  const [year, mon] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const start = `${month}-01`;
  const end = `${month}-${String(lastDay).padStart(2, "0")}`;
  return {
    departFrom: start > from ? start : from,
    departTo: end < to ? end : to,
  };
}

const civil = (time: number) => new Date(time).toISOString().slice(0, 10);
const offerKey = offerFingerprint;

function valueOrThrow<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

function bestComparison(fare: NormalizedFare, cash: NormalizedCashFare[], fx: FxRates, now: Date) {
  const equivalent = cash.filter(item => equivalentCash(fare, item));
  const fresh = (item: NormalizedCashFare) => Math.abs(Date.parse(item.observedAt) - Date.parse(fare.observedAt)) <= 2 * DAY_MS;
  const price = (item: NormalizedCashFare) => convertToBrl(item.price, fx, now, item.isSynthetic).amount ?? Infinity;
  return equivalent.sort((a, b) => Number(fresh(b)) - Number(fresh(a)) || price(a) - price(b)
    || b.observedAt.localeCompare(a.observedAt) || a.sourceKey.localeCompare(b.sourceKey))[0];
}

function demoObservations(routeId: string, fares: NormalizedFare[], fx: FxRates, now: Date): HistorySample[] {
  const representative = new Map<string, NormalizedFare>();
  for (const fare of fares) {
    if (!fare.isSynthetic) continue;
    const key = fare.kind === "award" ? fare.program : "cash";
    if (!representative.has(key)) representative.set(key, fare);
  }
  return [...representative.values()].flatMap(fare => Array.from({ length: 21 }, (_, index) => {
    const factor = [0.75, 1.45, 1.70, 1.9, 2.15, 1.5][index % 6];
    const price = fare.kind === "cash" ? fare.price.amount : fare.miles;
    return { routeId, kind: fare.kind, program: fare.kind === "award" ? fare.program : undefined,
      departDate: fare.departDate, isSynthetic: true, observedAt: new Date(now.getTime() - (21 - index) * DAY_MS).toISOString(),
      cashBrl: fare.kind === "cash" ? round2(price * factor) : null,
      miles: fare.kind === "award" ? Math.round(price * factor) : null,
      taxesBrl: fare.kind === "award" && fare.taxes ? convertToBrl(fare.taxes, fx, now, true).amount : null, dealScore: null };
  }));
}

export class MonitoringWorker {
  private readonly now: () => Date;
  private readonly workerId: string;
  constructor(private readonly repository: MonitoringRepository,
    private readonly providers: { cash: BaseCashProvider; award: BaseAwardProvider },
    private readonly options: WorkerOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.workerId = options.workerId ?? randomUUID();
    assertCompliance(providers.cash);
    assertCompliance(providers.award);
  }

  async runOnce(): Promise<number> {
    const claims = await this.repository.claim(this.options.batchSize ?? 4, this.workerId, this.now());
    if (!claims.length) return 0;
    const limit = Math.max(1, Math.min(this.options.concurrency ?? 3, claims.length));
    let cursor = 0;
    let count = 0;
    let firstError: unknown;
    const runners = Array.from({ length: limit }, async () => {
      while (cursor < claims.length) {
        const claim = claims[cursor++];
        try {
          count += await this.refresh(claim);
        } catch (error) {
          await this.releaseFailedClaim(claim).catch(() => {});
          if (firstError === undefined) firstError = error;
        }
      }
    });
    await Promise.all(runners);
    if (firstError !== undefined) throw firstError;
    return count;
  }

  private async releaseFailedClaim(claim: RouteClaim) {
    const now = this.now();
    const update = (kind: FareKind, failures: number, nextDate: string | null): ChannelUpdate => ({
      providerId: this.providers[kind].id, status: "PROVIDER_ERROR", errorCode: "INTERNAL_ERROR",
      fetchedAt: now.toISOString(), nextDate,
      nextRefreshAt: new Date(now.getTime() + refreshDelay(900, "PROVIDER_ERROR", failures + 1) * 1000).toISOString(),
      consecutiveFailures: Math.min(32767, failures + 1),
    });
    await this.repository.finish(claim, { snapshots: [], invalidate: [], updates: {
      cash: claim.nextCashRefreshAt <= now.toISOString() ? update("cash", claim.cashFailures, claim.nextCashDate) : undefined,
      award: claim.nextAwardRefreshAt <= now.toISOString() ? update("award", claim.awardFailures, claim.nextAwardDate) : undefined,
    } }, now);
  }

  private async refresh(claim: RouteClaim): Promise<number> {
    const started = this.now();
    const today = civil(started.getTime());
    const hasWindow = !!claim.departTo && claim.departTo >= today;
    const from = hasWindow && claim.departFrom && claim.departFrom > today ? claim.departFrom : today;
    const to = hasWindow && claim.departTo ? claim.departTo : civil(started.getTime() + ((this.options.horizonDays ?? 45) - 1) * DAY_MS);
    const dueDates = [
      [claim.nextCashRefreshAt, claim.nextCashDate], [claim.nextAwardRefreshAt, claim.nextAwardDate],
    ].filter(([refreshAt]) => refreshAt !== null && refreshAt <= started.toISOString())
      .map(([, date]) => date && date >= from && date <= to ? date : from).sort();
    const policy = refreshPolicy((Date.parse(dueDates[0] ?? from) - Date.parse(today)) / DAY_MS, claim.activeAlerts);
    const synthetic = this.providers.award.compliance.accessMethod === "mock" && this.providers.cash.compliance.accessMethod === "mock";

    const [cashResult, awardResult, existingResult, fxResult, priorHistoryResult] = await Promise.allSettled([
      this.collect("cash", claim, from, to, policy, started),
      this.collect("award", claim, from, to, policy, started),
      this.repository.routeSnapshots(claim.id),
      this.repository.latestFx(started, synthetic),
      this.repository.history({ routeIds: [claim.id], since: new Date(started.getTime() - 90 * DAY_MS),
        until: started, synthetic }),
    ]);
    const cash = valueOrThrow(cashResult);
    const award = valueOrThrow(awardResult);
    const existing = valueOrThrow(existingResult);
    const fx = valueOrThrow(fxResult);
    const priorHistory = valueOrThrow(priorHistoryResult);
    const finished = this.now();
    const change: RefreshCommit = { snapshots: [], updates: { cash: cash?.update, award: award?.update },
      invalidate: [...cash?.invalidate ?? [], ...award?.invalidate ?? []],
      replaceChannels: [],
      policy };
    // Mesma oferta em preços diferentes no mesmo lote (ex.: Travelpayouts sem preço na `sourceKey`): mantém a escolhida
    // por `isPreferredOffer` (menor tarifa), nunca a última da lista.
    const fetched = dedupeFaresByFingerprint([...cash?.fares ?? [], ...award?.fares ?? []]).fares.map(item => item.fare);
    const seeded = this.options.seedMockHistory && !priorHistory.length ? demoObservations(claim.id, fetched, fx, started) : [];
    if (seeded.length) change.history = seeded;
    const samples = [...priorHistory, ...seeded];
    const current = new Map(fetched.map(fare => [offerKey(fare), fare]));
    const cashOptions = new Map<string, NormalizedCashFare>();
    for (const snapshot of existing) {
      const fare = snapshot.fare;
      if (fare.kind !== "cash" || fare.departDate < today || change.invalidate.some(scope =>
        scope.kind === "cash" && scope.providerId === fare.providerId && scope.departDate === fare.departDate && !fare.returnDate)) continue;
      if (cash?.replaceRanges?.some(range => fare.providerId === cash.update.providerId
        && fare.departDate >= range.departFrom && fare.departDate <= range.departTo) && !current.has(snapshot.fingerprint)) continue;
      const incoming = current.get(snapshot.fingerprint);
      cashOptions.set(snapshot.fingerprint, incoming?.kind === "cash" ? incoming : fare);
    }
    for (const fare of fetched) if (fare.kind === "cash") cashOptions.set(offerKey(fare), fare);
    const cashFares = [...cashOptions.values()];
    const engine = new DealScoringEngine(() => finished);
    const datesInWindow = Math.floor((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
    const cycleDates = Math.ceil(datesInWindow / (this.options.datesPerRun ?? 1));
    const byFingerprint = new Map<string, SnapshotWrite>();
    for (const fare of fetched) {
      const comparison = fare.kind === "award" ? bestComparison(fare, cashFares, fx, finished) : undefined;
      const duration = [...cashFares, fare].filter(item => item.departDate === fare.departDate).map(item => item.durationMin)
        .filter((value): value is number => value !== undefined);
      const minRouteDurationMin = duration.length ? Math.min(...duration) : undefined;
      const stats = historyStats(samples, fare);
      const fingerprint = offerKey(fare);
      const ttlSeconds = fare.kind === "cash" && cash?.snapshotTtlSeconds
        ? cash.snapshotTtlSeconds
        : policy[fare.kind] * (fare.isSynthetic ? 1 : Math.max(1, cycleDates));
      const snapshot = { routeId: claim.id, fingerprint, fare, comparison, historyStats: stats, minRouteDurationMin,
        scoring: engine.evaluate({ fare, cash: comparison, fx, history: stats, minRouteDurationMin }),
        expiresAt: new Date(finished.getTime() + ttlSeconds * 1000).toISOString() };
      byFingerprint.set(fingerprint, snapshot);
    }
    if (cash?.replaceRanges?.length) {
      for (const range of cash.replaceRanges) {
        const keepFingerprints = cash.fares
          .filter(fare => fare.departDate >= range.departFrom && fare.departDate <= range.departTo)
          .map(offerKey);
        change.replaceChannels!.push({
          kind: "cash",
          providerId: cash.update.providerId,
          departFrom: range.departFrom,
          departTo: range.departTo,
          keepFingerprints,
        });
      }
    }
    if (!change.replaceChannels!.length) delete change.replaceChannels;
    // Keep saved comparison inputs in sync when an independent cash refresh changes availability.
    if (cash && cash.update.status !== "PROVIDER_ERROR"
      && (award?.update.status ?? claim.lastAwardStatus) !== "PROVIDER_ERROR") {
      const dates = new Set([...cash.fares, ...cash.invalidate].map(row => row.departDate));
      for (const snapshot of existing) {
        const { fare, fingerprint, historyStats: history, minRouteDurationMin } = snapshot;
        if (fare.kind !== "award" || !dates.has(fare.departDate) || byFingerprint.has(fingerprint)
          || change.invalidate.some(scope => scope.kind === "award" && scope.providerId === fare.providerId
          && scope.departDate === fare.departDate && !fare.returnDate)) continue;
        const comparison = bestComparison(fare, cashFares, fx, finished);
        byFingerprint.set(fingerprint, { ...snapshot, comparison, scoring: engine.evaluate({ fare, cash: comparison,
          fx, history, minRouteDurationMin }) });
      }
    }
    change.snapshots = [...byFingerprint.values()].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
    const committed = await this.repository.finish(claim, change, finished);
    if (committed?.length) await this.options.onSnapshotsUpserted?.(committed);
    return committed?.length ?? 0;
  }

  private async collect(kind: FareKind, claim: RouteClaim, from: string, to: string,
    policy: ReturnType<typeof refreshPolicy>, started: Date): Promise<
      {
        fares: NormalizedFare[];
        invalidate: RefreshCommit["invalidate"];
        update: ChannelUpdate;
        replaceRanges?: { departFrom: string; departTo: string }[];
        snapshotTtlSeconds?: number;
      } | undefined
  > {
    const channel = kind === "cash" ? {
      nextAt: claim.nextCashRefreshAt, date: claim.nextCashDate, failures: claim.cashFailures, provider: this.providers.cash,
    } : { nextAt: claim.nextAwardRefreshAt, date: claim.nextAwardDate, failures: claim.awardFailures, provider: this.providers.award };
    const newlyConfiguredAward =
      kind === "award" && claim.awardProviderId === "award_unconfigured" && channel.provider.id !== "award_unconfigured";
    if (!newlyConfiguredAward && channel.nextAt > started.toISOString()) return;

    // Canal de milhas sem provider pago configurado: adia 24h sem registrar PROVIDER_ERROR nem inventar assentos.
    if (kind === "award" && channel.provider.id === "award_unconfigured") {
      return {
        fares: [],
        invalidate: [],
        update: {
          providerId: channel.provider.id,
          status: "NO_RESULTS",
          fetchedAt: started.toISOString(),
          nextDate: null,
          nextRefreshAt: new Date(started.getTime() + DAY_MS).toISOString(),
          consecutiveFailures: 0,
        },
      };
    }

    // Coleta em lote mensal para provedores cash que suportam feed por mês (ex.: Travelpayouts econômica),
    // respeitando estritamente a janela [from, to] (incluindo alertas futuros) com rodízio por nextDate.
    const monthly = kind === "cash" && claim.cabin === "economy"
      ? (channel.provider as Partial<MonthlyCashCapableProvider>)
      : undefined;
    if (monthly && typeof monthly.fetchMonthFares === "function") {
      const windowMonths = monthsInWindow(from, to);
      const batchLimit = Math.max(1, this.options.monthsPerRun ?? 2);
      const cursorMonth = channel.date && channel.date >= from && channel.date <= to ? channel.date.slice(0, 7) : windowMonths[0];
      const startIdx = Math.max(0, windowMonths.indexOf(cursorMonth));
      const months: string[] = [];
      for (let i = 0; i < Math.min(batchLimit, windowMonths.length); i++) {
        months.push(windowMonths[(startIdx + i) % windowMonths.length]);
      }
      const nextMonth = windowMonths[(startIdx + months.length) % windowMonths.length];
      const nextDate = nextMonth === windowMonths[0] ? from : `${nextMonth}-01`;

      const results = await Promise.all(
        months.map(async month => {
          try {
            return { month, res: await monthly.fetchMonthFares!(claim.origin, claim.destination, month, policy.tier) };
          } catch {
            return { month, res: providerFailure(channel.provider.id, this.now(), "NETWORK_ERROR") };
          }
        }),
      );
      const fares: NormalizedFare[] = [];
      const replaceRanges: { departFrom: string; departTo: string }[] = [];
      let succeededMonths = 0;
      let error: Extract<ProviderFetchResult<NormalizedFare>, { status: "PROVIDER_ERROR" }> | undefined;
      for (const { month, res: item } of results) {
        if (item.status === "OK") {
          succeededMonths++;
          for (const fare of item.fares) {
            if (fare.departDate >= from && fare.departDate <= to) fares.push(fare);
          }
          if (!item.partial) replaceRanges.push(monthBounds(month, from, to));
        } else if (item.status === "NO_RESULTS") {
          succeededMonths++;
          if (item.complete) replaceRanges.push(monthBounds(month, from, to));
        } else if (item.status === "PROVIDER_ERROR" && !error) {
          error = item;
        }
      }
      const scheduledFrom = this.now();
      const baseDelay = claim.activeAlerts > 0 ? 3600 : (this.options.monthlyCashTtlSeconds ?? 14400);
      if (error && !succeededMonths) {
        const failures = ["NOT_CONFIGURED", "QUOTA_EXCEEDED", "RATE_LIMITED"].includes(error.errorCode)
          ? channel.failures
          : Math.min(32767, channel.failures + 1);
        const delay = refreshDelay(baseDelay, "PROVIDER_ERROR", failures, error.retryAfterSec,
          error.retryable === false && error.errorCode !== "QUOTA_EXCEEDED");
        return {
          fares: [],
          invalidate: [],
          update: {
            providerId: error.providerId,
            status: "PROVIDER_ERROR",
            fetchedAt: error.fetchedAt,
            nextDate: channel.date,
            nextRefreshAt: new Date(scheduledFrom.getTime() + delay * 1000).toISOString(),
            consecutiveFailures: failures,
            errorCode: error.errorCode,
            errorMessage: error.message,
          },
        };
      }
      const status = fares.length ? "OK" : "NO_RESULTS";
      const delay = status === "OK" ? baseDelay : Math.max(baseDelay, 3600);
      return {
        fares,
        invalidate: [],
        replaceRanges,
        snapshotTtlSeconds: Math.max(6 * 3600, delay + 7200),
        update: {
          providerId: channel.provider.id,
          status,
          fetchedAt: scheduledFrom.toISOString(),
          nextDate,
          nextRefreshAt: new Date(scheduledFrom.getTime() + delay * 1000).toISOString(),
          consecutiveFailures: 0,
        },
      };
    }

    let date = channel.date && channel.date >= from && channel.date <= to ? channel.date : from;
    const fares: NormalizedFare[] = [];
    const invalidate: RefreshCommit["invalidate"] = [];
    let failures = 0;
    let result: ProviderFetchResult<NormalizedFare> | undefined;
    for (let index = 0; index < (this.options.datesPerRun ?? 1); index++) {
      const input: ProviderQuery = { origin: claim.origin, destination: claim.destination, cabin: claim.cabin, departDate: date, tier: policy.tier };
      try {
        result = await channel.provider.fetchFares(input);
      } catch {
        result = providerFailure(channel.provider.id, this.now(), "NETWORK_ERROR");
      }
      if (result.status === "PROVIDER_ERROR") {
        failures = ["NOT_CONFIGURED", "QUOTA_EXCEEDED", "RATE_LIMITED"].includes(result.errorCode) ? channel.failures : Math.min(32767, channel.failures + 1);
        break;
      }
      if (result.status === "OK") fares.push(...result.fares);
      if (result.status === "NO_RESULTS" && result.complete) invalidate.push({ kind, providerId: result.providerId, departDate: date });
      // Ao terminar uma coluna semanal, passe ao próximo dia da semana.
      const step = Math.max(1, this.options.dateStepDays ?? 1);
      const offset = (Date.parse(date) - Date.parse(from)) / DAY_MS;
      const nextDate = civil(Date.parse(date) + step * DAY_MS);
      const nextColumn = civil(Date.parse(from) + ((offset + 1) % step) * DAY_MS);
      date = nextDate <= to ? nextDate : nextColumn <= to ? nextColumn : from;
      if (date === from) break;
    }
    if (!result) return;
    const status = result.status === "PROVIDER_ERROR" || !fares.length ? result.status : "OK";
    const scheduledFrom = this.now();
    const error = result.status === "PROVIDER_ERROR" ? result : undefined;
    const delay = refreshDelay(policy[kind], status, failures, error?.retryAfterSec,
      error?.retryable === false && error.errorCode !== "QUOTA_EXCEEDED");
    return { fares, invalidate, update: {
      providerId: result.providerId, status, fetchedAt: result.fetchedAt, nextDate: date,
      nextRefreshAt: new Date(scheduledFrom.getTime() + delay * 1000).toISOString(),
      consecutiveFailures: failures, errorCode: error?.errorCode, errorMessage: error?.message,
    } };
  }
}
