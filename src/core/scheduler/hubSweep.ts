import type { NormalizedCashFare, ProviderErrorCode, ProviderFetchResult } from "../contracts";
import { DAY_MS, DealScoringEngine } from "../cpm/engine";
import { dedupeFaresByFingerprint } from "../db/fingerprint";
import type { ChannelUpdate, MonitoringRepository, RefreshCommit, RouteClaim, RouteInput, SnapshotRecord, SnapshotWrite } from "../db/repository";
import type { SharedSearchCache } from "../db/searchCache";
import { historyStats } from "./history";

/** 14 principais hubs brasileiros varridos pelo feed de econômica Travelpayouts (Aviasales Data API, sem custo). */
export const BRAZIL_HUBS = [
  "GRU", "GIG", "VCP", "CGH", "SDU", "BSB", "CNF", "VIX", "SSA", "REC", "FOR", "POA", "CWB", "FLN",
] as const;

/** Mesmo `region_tag` das rotas descobertas pela busca ao vivo, para aparecerem juntas no `/explorar`. */
export const HUB_SWEEP_REGION = "Explorar";
export const HUB_SWEEP_DEFAULT_LIMIT = 30;
export const HUB_SWEEP_DEFAULT_INTERVAL_SEC = 6 * 3600;
/**
 * Lease curto do lock do hub enquanto a coleta/gravação está em andamento: se o processo cair no meio, o hub
 * volta a ficar disponível em 15 min. O cooldown completo (`intervalSeconds`) só é gravado após a persistência.
 */
export const HUB_SWEEP_LEASE_SEC = 15 * 60;
/** Cooldown curto do hub quando a gravação falha (nova tentativa no próximo ciclo, sem esperar 6h). */
export const HUB_SWEEP_PERSIST_RETRY_SEC = 60;
/**
 * Rotas de descoberta criadas só pelo sweep (sem demanda nem alerta) ficam fora da coleta periódica de milhas:
 * o canal `award` já nasce estacionado bem no futuro (`ensureRoutes(..., { deferAwardUntil })`), sem status nem
 * provedor, e o `finish()` só o mantém estacionado se a rota seguir sem alerta. Um alerta novo antecipa o canal
 * (`scheduleAlert` usa `LEAST(next_award_refresh_at, now)`, inclusive com a rota travada), e rotas curadas/com
 * alertas nunca são tocadas.
 */
export const DISCOVERY_AWARD_PARK_MS = 365 * DAY_MS;
/** Erros que encerram o sweep inteiro: insistir só queimaria cota ou desrespeitaria `Retry-After`. */
const STOP_CODES: ReadonlySet<ProviderErrorCode> = new Set(["RATE_LIMITED", "QUOTA_EXCEEDED"]);

/** Feed de econômica por origem (`TravelpayoutsCashProvider.fetchExploreFares`). */
export interface HubExplorer {
  readonly id: string;
  fetchExploreFares(origin: string, destination?: string, limit?: number, tier?: number):
    Promise<ProviderFetchResult<NormalizedCashFare>>;
}

export interface HubSweepConfig {
  enabled: boolean;
  hubs: readonly string[];
  /** Ofertas por hub (1..30, teto do endpoint `prices_for_dates`). */
  limit: number;
  /** Intervalo mínimo entre varreduras do mesmo hub (lock persistente compartilhado entre execuções `--once`). */
  intervalSeconds: number;
}

export interface HubSweepDeps {
  repo: Pick<MonitoringRepository, "ensureRoutes" | "claimRoutes" | "finish" | "latestFx" | "history">;
  explorer: HubExplorer;
  /**
   * Lock persistente (`shared_refresh_locks` no Neon). Sem ele, o throttle fica a cargo do chamador.
   * Se `tryAcquireRefreshLock` lançar (PostgreSQL indisponível), o hub é pulado e a falha registrada em `lockFailures`.
   */
  lock?: Pick<SharedSearchCache, "tryAcquireRefreshLock" | "finishRefreshLock">;
  now?: () => Date;
  onSnapshotsUpserted?: (snapshots: SnapshotRecord[]) => Promise<void>;
  workerId?: string;
}

export interface HubSweepReport {
  hubsAttempted: number;
  hubsWithFares: number;
  hubsNoResults: number;
  hubsSkipped: number;
  /** Hubs pulados porque o lock persistente falhou (nunca há fallback para lock em memória). */
  lockFailures: string[];
  apiCalls: number;
  fares: number;
  duplicatesDropped: number;
  routesWritten: number;
  /**
   * Rotas que o sweep não conseguiu gravar por lock: já travadas por outro worker no `claimRoutes` ou com o lock
   * perdido antes do `finish()` (retorno `null`). Os hubs dessas rotas voltam no cooldown curto, não em 6h.
   */
  routesLocked: number;
  /** Rotas cuja gravação falhou (lock liberado na hora); qualquer falha encurta o cooldown dos hubs coletados. */
  routesFailed: number;
  snapshots: number;
  errors: { hub: string; errorCode: ProviderErrorCode }[];
  stoppedBy?: ProviderErrorCode;
}

const truthy = (value: string | undefined, fallback: boolean) => {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return fallback;
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
};

const positiveInt = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Lê a configuração do sweep. Padrão: habilitado somente quando o provedor de dinheiro é o Travelpayouts
 * configurado (`cashIsTravelpayouts`); `TRAVELPAYOUTS_HUB_SWEEP_ENABLED=false` desliga explicitamente.
 */
export function hubSweepConfig(env: Record<string, string | undefined>, cashIsTravelpayouts: boolean): HubSweepConfig {
  return {
    enabled: cashIsTravelpayouts && truthy(env.TRAVELPAYOUTS_HUB_SWEEP_ENABLED, true),
    hubs: BRAZIL_HUBS,
    limit: Math.min(30, positiveInt(env.TRAVELPAYOUTS_HUB_SWEEP_LIMIT, HUB_SWEEP_DEFAULT_LIMIT)),
    intervalSeconds: Math.max(900, positiveInt(env.TRAVELPAYOUTS_HUB_SWEEP_INTERVAL_SEC, HUB_SWEEP_DEFAULT_INTERVAL_SEC)),
  };
}

const civil = (date: Date) => date.toISOString().slice(0, 10);
const routeKey = (origin: string, destination: string) => `${origin}|${destination}|economy`;

/**
 * Varredura inteligente de hubs brasileiros (pré-aquecimento do cache `fare_snapshots`):
 * 1) chamadas HTTP sequenciais por hub, fora de qualquer transação SQL, respeitando `ProviderBudget` (tier 2,
 *    preserva os 10% reservados a alertas) e parando com graça em `RATE_LIMITED`/`QUOTA_EXCEEDED`;
 * 2) deduplicação por fingerprint mantendo a menor tarifa elegível;
 * 3) `ensureRoutes` + `claimRoutes` (SKIP LOCKED) + `finish` com upsert em lote ordenado por rota.
 * `NO_RESULTS` nunca conta como falha e nenhum erro de provedor apaga cache existente.
 */
export class HubSweep {
  private readonly now: () => Date;

  constructor(private readonly deps: HubSweepDeps, private readonly config: HubSweepConfig) {
    this.now = deps.now ?? (() => new Date());
  }

  async run(): Promise<HubSweepReport> {
    const report: HubSweepReport = {
      hubsAttempted: 0, hubsWithFares: 0, hubsNoResults: 0, hubsSkipped: 0, lockFailures: [], apiCalls: 0, fares: 0,
      duplicatesDropped: 0, routesWritten: 0, routesLocked: 0, routesFailed: 0, snapshots: 0, errors: [],
    };
    if (!this.config.enabled) return report;
    /** Hubs com ofertas cujo lock segue no lease curto até a gravação terminar. */
    const pendingHubs: string[] = [];
    /** Hubs com ao menos uma rota não gravada (travada por outro worker, lock perdido ou falha de gravação). */
    const retryHubs = new Set<string>();
    let completed = false;
    try {
      const collected = await this.collect(report, pendingHubs);
      if (collected.length) await this.persist(collected, report, retryHubs);
      completed = true;
    } finally {
      // Cooldown completo só para o hub cujas rotas foram todas gravadas; caso contrário ele volta em ~1 min.
      for (const hub of pendingHubs) {
        const done = completed && !retryHubs.has(hub);
        await this.finishHubLock(hub, done ? "ok" : "error", done ? this.config.intervalSeconds : HUB_SWEEP_PERSIST_RETRY_SEC);
      }
    }
    return report;
  }

  private lockKey(hub: string) {
    return `hub-sweep:${this.deps.explorer.id}:${hub}`;
  }

  private async finishHubLock(hub: string, status: "ok" | "error", seconds: number) {
    await this.deps.lock?.finishRefreshLock(this.lockKey(hub), status, seconds, this.now())
      .catch(() => console.error(`Falha ao atualizar o lock do sweep do hub ${hub}.`));
  }

  /** Fase HTTP: nenhuma transação SQL aberta aqui (apenas locks curtos e autocommit do throttle). */
  private async collect(report: HubSweepReport, pendingHubs: string[]): Promise<{ hub: string; fare: NormalizedCashFare }[]> {
    const fares: { hub: string; fare: NormalizedCashFare }[] = [];
    const { explorer, lock } = this.deps;
    for (const hub of [...new Set(this.config.hubs)]) {
      if (lock) {
        let acquired: boolean;
        try {
          acquired = await lock.tryAcquireRefreshLock(this.lockKey(hub), HUB_SWEEP_LEASE_SEC, this.now());
        } catch {
          // PostgreSQL configurado mas indisponível: pula o hub (sem fallback silencioso para lock em memória).
          report.lockFailures.push(hub);
          console.error(`Falha ao obter o lock persistente do sweep do hub ${hub}; hub pulado.`);
          continue;
        }
        if (!acquired) {
          report.hubsSkipped++;
          continue;
        }
      }
      report.hubsAttempted++;
      let result: ProviderFetchResult<NormalizedCashFare>;
      try {
        result = await explorer.fetchExploreFares(hub, undefined, this.config.limit, 2);
      } catch {
        result = { status: "PROVIDER_ERROR", providerId: explorer.id, errorCode: "NETWORK_ERROR", message: "Falha de rede.",
          retryable: true, apiCallsUsed: 0, fetchedAt: this.now().toISOString() };
      }
      report.apiCalls += result.apiCallsUsed;
      if (result.status === "PROVIDER_ERROR") {
        report.errors.push({ hub, errorCode: result.errorCode });
        await this.finishHubLock(hub, "error", Math.max(5, result.retryAfterSec ?? 60));
        if (STOP_CODES.has(result.errorCode) || !result.retryable) {
          report.stoppedBy = result.errorCode;
          break;
        }
        continue;
      }
      if (result.status === "NO_RESULTS" || !result.fares.length) {
        // Nada a gravar: o cooldown completo já pode ser registrado.
        await this.finishHubLock(hub, "ok", this.config.intervalSeconds);
        report.hubsNoResults++;
        continue;
      }
      report.hubsWithFares++;
      pendingHubs.push(hub);
      fares.push(...result.fares.map(fare => ({ hub, fare })));
    }
    return fares;
  }

  /** Fase SQL: só depois de toda a coleta HTTP. Cada rota é gravada numa transação curta própria (`finish`). */
  private async persist(raw: { hub: string; fare: NormalizedCashFare }[], report: HubSweepReport, retryHubs: Set<string>) {
    const now = this.now();
    const today = civil(now);
    const eligible = raw.map(item => item.fare).filter(fare => fare.cabin === "economy" && fare.origin !== fare.destination
      && fare.departDate >= today && !fare.returnDate && fare.price.amount > 0);
    /** Hubs de origem de cada rota (uma rota pode vir de mais de um hub) para o cooldown por hub. */
    const hubsByRoute = new Map<string, Set<string>>();
    for (const { hub, fare } of raw) {
      const key = routeKey(fare.origin, fare.destination);
      hubsByRoute.set(key, (hubsByRoute.get(key) ?? new Set()).add(hub));
    }
    const retry = (origin: string, destination: string) => {
      for (const hub of hubsByRoute.get(routeKey(origin, destination)) ?? []) retryHubs.add(hub);
    };
    const { fares: unique, dropped } = dedupeFaresByFingerprint(eligible);
    report.fares = unique.length;
    report.duplicatesDropped = dropped;
    if (!unique.length) return;

    const byRoute = new Map<string, { input: RouteInput; fares: { fingerprint: string; fare: NormalizedCashFare }[] }>();
    for (const item of unique) {
      const key = routeKey(item.fare.origin, item.fare.destination);
      let entry = byRoute.get(key);
      if (!entry) {
        entry = { input: { origin: item.fare.origin, destination: item.fare.destination, cabin: "economy", region: HUB_SWEEP_REGION },
          fares: [] };
        byRoute.set(key, entry);
      }
      entry.fares.push(item);
    }

    const inputs = [...byRoute.values()].map(entry => entry.input)
      .sort((a, b) => routeKey(a.origin, a.destination).localeCompare(routeKey(b.origin, b.destination)));
    // Rotas novas já nascem com o canal de milhas estacionado: mesmo se `history()`/`finish()` falharem depois,
    // a rota de descoberta nunca fica com milhas vencidas disputando a cota do scheduler.
    const states = await this.deps.repo.ensureRoutes(inputs, now,
      { deferAwardUntil: new Date(now.getTime() + DISCOVERY_AWARD_PARK_MS) });
    const claims = await this.deps.repo.claimRoutes(states.map(state => state.id), this.deps.workerId ?? "hub-sweep", now);
    const claimed = new Set(claims.map(claim => routeKey(claim.origin, claim.destination)));
    for (const { input } of byRoute.values()) {
      if (claimed.has(routeKey(input.origin, input.destination))) continue;
      report.routesLocked++;
      retry(input.origin, input.destination);
    }
    if (!claims.length) return;

    // Toda rota reivindicada e ainda não finalizada é liberada no `finally` (nada fica travado por 10 min).
    const pending = new Map(claims.map(claim => [claim.id, claim]));
    try {
      await this.writeClaims(claims, byRoute, pending, report, now, retry);
    } catch (error) {
      report.routesFailed += pending.size;
      for (const claim of pending.values()) retry(claim.origin, claim.destination);
      throw error;
    } finally {
      for (const claim of pending.values()) await this.release(claim, now);
    }
  }

  private async writeClaims(
    claims: RouteClaim[],
    byRoute: Map<string, { input: RouteInput; fares: { fingerprint: string; fare: NormalizedCashFare }[] }>,
    pending: Map<string, RouteClaim>,
    report: HubSweepReport,
    now: Date,
    retry: (origin: string, destination: string) => void,
  ) {
    const fx = await this.deps.repo.latestFx(now, false);
    const history = await this.deps.repo.history({ routeIds: claims.map(claim => claim.id),
      since: new Date(now.getTime() - 90 * DAY_MS), until: now, synthetic: false });
    const engine = new DealScoringEngine(() => now);
    const snapshotTtlMs = Math.max(6 * 3600, this.config.intervalSeconds + 2 * 3600) * 1000;
    // Rotas de descoberta passam a ser renovadas pelo próprio sweep (1 chamada cobre até 30 rotas), não pelo
    // feed mensal do worker (2 chamadas por rota a cada 4h) — economia direta de cota diária.
    const routeRefreshMs = Math.max(DAY_MS, 2 * this.config.intervalSeconds * 1000);

    for (const claim of [...claims].sort((a, b) => routeKey(a.origin, a.destination).localeCompare(routeKey(b.origin, b.destination)))) {
      const entry = byRoute.get(routeKey(claim.origin, claim.destination));
      if (!entry) continue;
      const samples = history.filter(sample => sample.routeId === claim.id);
      const durations = entry.fares.map(item => item.fare.durationMin).filter((value): value is number => !!value && value > 0);
      const minRouteDurationMin = durations.length ? Math.min(...durations) : undefined;
      const snapshots: SnapshotWrite[] = entry.fares.map(({ fingerprint, fare }) => {
        const stats = historyStats(samples, fare);
        return { routeId: claim.id, fingerprint, fare, historyStats: stats, minRouteDurationMin,
          scoring: engine.evaluate({ fare, fx, history: stats, minRouteDurationMin }),
          expiresAt: new Date(now.getTime() + snapshotTtlMs).toISOString() };
      });
      try {
        const saved = await this.deps.repo.finish(claim, { snapshots, invalidate: [], ...this.schedule(claim, now, routeRefreshMs) }, now);
        pending.delete(claim.id);
        if (!saved) {
          // Lock perdido (lease vencido/reivindicado por outro worker): nada foi gravado, o hub tenta de novo logo.
          report.routesLocked++;
          retry(claim.origin, claim.destination);
          continue;
        }
        report.routesWritten++;
        report.snapshots += saved.length;
        if (saved.length) {
          try { await this.deps.onSnapshotsUpserted?.(saved); }
          catch { console.error("Falha ao avaliar alertas do sweep de hubs."); }
        }
      } catch {
        report.routesFailed++;
        retry(claim.origin, claim.destination);
        pending.delete(claim.id);
        await this.release(claim, now);
        console.error("Falha ao gravar snapshots do sweep de hubs; demais rotas preservadas.");
      }
    }
  }

  /**
   * Só assume o agendamento de rotas de descoberta (`Explorar`, sem alertas ativos). Rotas curadas ou com
   * alertas mantêm o agendamento/rodízio do worker intactos: o sweep apenas acrescenta snapshots.
   */
  private schedule(claim: RouteClaim, now: Date, routeRefreshMs: number): Pick<RefreshCommit, "updates" | "deferAwardUntil"> {
    if (claim.region !== HUB_SWEEP_REGION || claim.activeAlerts > 0) return { updates: {} };
    const cash: ChannelUpdate = { providerId: this.deps.explorer.id, status: "OK", fetchedAt: now.toISOString(),
      nextDate: claim.nextCashDate,
      nextRefreshAt: new Date(Math.max(Date.parse(claim.nextCashRefreshAt), now.getTime() + routeRefreshMs)).toISOString(),
      consecutiveFailures: 0 };
    // Canal de milhas nunca coletado (rota nascida no sweep): estaciona sem status/provedor para não disputar a
    // cota de milhas do worker. Rotas cujo canal de milhas já foi usado mantêm o agendamento intacto.
    const untouchedAward = !claim.awardProviderId && !claim.lastAwardStatus && !claim.lastAwardFetchedAt;
    return untouchedAward
      ? { updates: { cash }, deferAwardUntil: new Date(now.getTime() + DISCOVERY_AWARD_PARK_MS).toISOString() }
      : { updates: { cash } };
  }

  private async release(claim: RouteClaim, now: Date) {
    await this.deps.repo.finish(claim, { snapshots: [], invalidate: [], updates: {} }, now).catch(() => {});
  }
}
