import { describe, expect, it, vi } from "vitest";
import { parsedAlertDraftSchema, type NormalizedAwardFare, type NormalizedCashFare, type ProviderErrorCode,
  type ProviderFetchResult } from "../contracts";
import { dedupeFaresByFingerprint, isPreferredOffer, offerFingerprint } from "../db/fingerprint";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { MemorySharedSearchCache } from "../db/searchCache";
import { TravelpayoutsCashProvider } from "../providers/cash/travelpayouts";
import { BRAZIL_HUBS, DISCOVERY_AWARD_PARK_MS, HubSweep, hubSweepConfig, type HubExplorer, type HubSweepConfig } from "./hubSweep";

const NOW = new Date("2026-12-11T12:00:00Z");
const now = () => NOW;

function fare(origin: string, destination: string, price: number, overrides: Partial<NormalizedCashFare> = {}): NormalizedCashFare {
  const departDate = overrides.departDate ?? "2027-02-10";
  return {
    kind: "cash",
    providerId: "travelpayouts",
    sourceKey: `${origin}|${destination}|${departDate}T10:00:00-03:00|G3|G31500|0`,
    origin,
    destination,
    departDate,
    cabin: "economy",
    price: { amount: price, currency: "BRL" },
    flightNumbers: ["G31500"],
    operatingCarriers: ["G3"],
    stops: 0,
    durationMin: 180,
    availability: "unconfirmed",
    isSynthetic: false,
    observedAt: NOW.toISOString(),
    ...overrides,
  };
}

const ok = (fares: NormalizedCashFare[]): ProviderFetchResult<NormalizedCashFare> =>
  ({ status: "OK", providerId: "travelpayouts", fares, apiCallsUsed: 1, partial: false, fetchedAt: NOW.toISOString() });
const empty = (): ProviderFetchResult<NormalizedCashFare> =>
  ({ status: "NO_RESULTS", providerId: "travelpayouts", fares: [], apiCallsUsed: 1, complete: true, fetchedAt: NOW.toISOString() });
const failure = (errorCode: ProviderErrorCode, retryable = true): ProviderFetchResult<NormalizedCashFare> =>
  ({ status: "PROVIDER_ERROR", providerId: "travelpayouts", errorCode, message: "erro", retryable, retryAfterSec: 30,
    apiCallsUsed: 0, fetchedAt: NOW.toISOString() });

function explorer(byHub: Record<string, ProviderFetchResult<NormalizedCashFare>>) {
  const fetchExploreFares = vi.fn(async (origin: string) => byHub[origin] ?? empty());
  return { id: "travelpayouts", fetchExploreFares } satisfies HubExplorer & { fetchExploreFares: typeof fetchExploreFares };
}

const config = (hubs: readonly string[]): HubSweepConfig => ({ enabled: true, hubs, limit: 30, intervalSeconds: 6 * 3600 });

describe("HubSweep — varredura de hubs brasileiros (Travelpayouts)", () => {
  it("varre vários hubs fora de transação, grava snapshots por rota e aciona onSnapshotsUpserted", async () => {
    const repo = new MemoryMonitoringRepository();
    const source = explorer({
      GRU: ok([fare("GRU", "REC", 420), fare("GRU", "LIS", 2890)]),
      GIG: ok([fare("GIG", "SSA", 380)]),
    });
    const hook = vi.fn(async () => {});
    const report = await new HubSweep({ repo, explorer: source, now, onSnapshotsUpserted: hook }, config(["GRU", "GIG", "VCP"])).run();

    expect(source.fetchExploreFares).toHaveBeenCalledTimes(3);
    expect(source.fetchExploreFares).toHaveBeenCalledWith("GRU", undefined, 30, 2);
    expect(report).toMatchObject({ hubsAttempted: 3, hubsWithFares: 2, hubsNoResults: 1, apiCalls: 3, fares: 3,
      routesWritten: 3, snapshots: 3, errors: [] });
    expect(report.stoppedBy).toBeUndefined();
    expect(hook).toHaveBeenCalledTimes(3);

    const routes = await repo.routeStates({});
    expect(routes.map(route => `${route.origin}-${route.destination}`).sort()).toEqual(["GIG-SSA", "GRU-LIS", "GRU-REC"]);
    expect(routes.every(route => route.region === "Explorar" && route.lastCashStatus === "OK" && route.cashFailures === 0)).toBe(true);
    const gruRec = routes.find(route => route.destination === "REC")!;
    const [snapshot] = await repo.routeSnapshots(gruRec.id);
    expect(snapshot.fare).toMatchObject({ origin: "GRU", destination: "REC", price: { amount: 420 } });
    expect(snapshot.fingerprint).toBe(offerFingerprint(snapshot.fare));
  });

  it("deduplica fingerprints repetidos mantendo a menor tarifa antes do upsert em lote", async () => {
    const repo = new MemoryMonitoringRepository();
    const finish = vi.spyOn(repo, "finish");
    const cheap = fare("GRU", "REC", 399);
    const source = explorer({
      GRU: ok([fare("GRU", "REC", 450), cheap, fare("GRU", "REC", 470)]),
    });
    const report = await new HubSweep({ repo, explorer: source, now }, config(["GRU"])).run();

    expect(report).toMatchObject({ fares: 1, duplicatesDropped: 2, snapshots: 1 });
    const writes = finish.mock.calls.flatMap(([, change]) => change.snapshots);
    expect(writes).toHaveLength(1);
    expect(new Set(writes.map(write => write.fingerprint)).size).toBe(writes.length);
    expect(writes[0].fare).toMatchObject({ price: { amount: 399 } });
  });

  it("descarta tarifas inelegíveis (data passada, mesmo aeroporto) sem gravar nada", async () => {
    const repo = new MemoryMonitoringRepository();
    const source = explorer({
      GRU: ok([fare("GRU", "REC", 300, { departDate: "2026-12-01" }), fare("GRU", "GRU", 100)]),
    });
    const report = await new HubSweep({ repo, explorer: source, now }, config(["GRU"])).run();
    expect(report).toMatchObject({ fares: 0, routesWritten: 0 });
    expect(await repo.routeStates({})).toEqual([]);
  });

  it.each(["RATE_LIMITED", "QUOTA_EXCEEDED"] as const)("interrompe com graça em %s preservando o que já foi coletado", async code => {
    const repo = new MemoryMonitoringRepository();
    const source = explorer({
      GRU: ok([fare("GRU", "REC", 420)]),
      GIG: failure(code, code === "RATE_LIMITED"),
      VCP: ok([fare("VCP", "CNF", 250)]),
    });
    const report = await new HubSweep({ repo, explorer: source, now }, config(["GRU", "GIG", "VCP"])).run();

    expect(report.stoppedBy).toBe(code);
    expect(report.errors).toEqual([{ hub: "GIG", errorCode: code }]);
    expect(source.fetchExploreFares).toHaveBeenCalledTimes(2);
    expect(source.fetchExploreFares).not.toHaveBeenCalledWith("VCP", undefined, 30, 2);
    expect(report).toMatchObject({ routesWritten: 1, snapshots: 1 });
    const [route] = await repo.routeStates({});
    expect(route).toMatchObject({ origin: "GRU", destination: "REC", lastCashStatus: "OK" });
  });

  it("segue para o próximo hub em erro transitório e trata exceções como NETWORK_ERROR", async () => {
    const repo = new MemoryMonitoringRepository();
    const source = explorer({ GIG: ok([fare("GIG", "SSA", 380)]) });
    source.fetchExploreFares.mockImplementationOnce(async () => { throw new Error("socket"); });
    const report = await new HubSweep({ repo, explorer: source, now }, config(["GRU", "GIG"])).run();
    expect(report.errors).toEqual([{ hub: "GRU", errorCode: "NETWORK_ERROR" }]);
    expect(report.stoppedBy).toBeUndefined();
    expect(report).toMatchObject({ hubsWithFares: 1, snapshots: 1 });
  });

  it("NO_RESULTS não conta como falha nem apaga o cache existente da rota", async () => {
    const repo = new MemoryMonitoringRepository();
    await new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "REC", 420)]) }), now }, config(["GRU"])).run();
    const report = await new HubSweep({ repo, explorer: explorer({}), now: () => new Date(NOW.getTime() + 7 * 3600_000) },
      config(["GRU"])).run();

    expect(report).toMatchObject({ hubsNoResults: 1, errors: [], routesWritten: 0 });
    const [route] = await repo.routeStates({});
    expect(route).toMatchObject({ cashFailures: 0, consecutiveFailures: 0, lastCashStatus: "OK" });
    expect(await repo.routeSnapshots(route.id)).toHaveLength(1);
  });

  it("assume o agendamento apenas de rotas de descoberta e preserva rotas curadas do worker", async () => {
    const repo = new MemoryMonitoringRepository();
    const [curated] = await repo.ensureRoutes([{ origin: "GRU", destination: "REC", cabin: "economy", region: "Brasil" }], NOW);
    const source = explorer({ GRU: ok([fare("GRU", "REC", 420), fare("GRU", "LIS", 2890)]) });
    await new HubSweep({ repo, explorer: source, now }, config(["GRU"])).run();

    const routes = await repo.routeStates({});
    const brasil = routes.find(route => route.id === curated.id)!;
    expect(brasil).toMatchObject({ region: "Brasil", nextCashRefreshAt: curated.nextCashRefreshAt,
      nextAwardRefreshAt: curated.nextAwardRefreshAt, lastCashStatus: null });
    expect(await repo.routeSnapshots(curated.id)).toHaveLength(1);
    const discovery = routes.find(route => route.destination === "LIS")!;
    expect(Date.parse(discovery.nextCashRefreshAt)).toBeGreaterThanOrEqual(NOW.getTime() + 24 * 3600_000);
    // Canal de milhas estacionado sem inventar status nem provedor.
    expect(discovery).toMatchObject({ awardProviderId: null, lastAwardStatus: null });
    expect(discovery.nextAwardRefreshAt).toBe(new Date(NOW.getTime() + DISCOVERY_AWARD_PARK_MS).toISOString());
  });

  it("rotas criadas pelo sweep não disputam a cota de milhas do scheduler; curadas e com alerta seguem elegíveis", async () => {
    const repo = new MemoryMonitoringRepository();
    const [curated] = await repo.ensureRoutes([{ origin: "GRU", destination: "REC", cabin: "economy", region: "Brasil" }], NOW);
    await new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "REC", 420), fare("GRU", "LIS", 2890)]) }), now },
      config(["GRU"])).run();
    const discovery = (await repo.routeStates({})).find(route => route.destination === "LIS")!;

    // Uma hora depois: só a rota curada (milhas vencidas desde a criação) é reivindicada pelo scheduler periódico.
    const later = new Date(NOW.getTime() + 3600_000);
    const claimed = await repo.claim(50, "worker", later);
    expect(claimed.map(claim => claim.id)).toEqual([curated.id]);
    expect(claimed[0].nextAwardRefreshAt <= later.toISOString()).toBe(true);
    await repo.finish(claimed[0], { snapshots: [], invalidate: [], updates: {} }, later);

    // Mesmo quando o dinheiro vence (sweep parado), o canal de milhas da descoberta continua fora do rodízio.
    const cashDue = new Date(NOW.getTime() + 2 * 86_400_000);
    const [dueClaim] = (await repo.claim(50, "worker", cashDue)).filter(claim => claim.id === discovery.id);
    expect(dueClaim.nextCashRefreshAt <= cashDue.toISOString()).toBe(true);
    expect(dueClaim.nextAwardRefreshAt > cashDue.toISOString()).toBe(true);
    await repo.finish(dueClaim, { snapshots: [], invalidate: [], updates: {} }, cashDue);

    // Um alerta novo na rota de descoberta volta a antecipar o canal de milhas.
    const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"],
      departFrom: "2027-02-01", departTo: "2027-02-28", cabins: ["economy"] });
    await repo.createAlert("owner-1", draft, cashDue);
    const afterAlert = (await repo.routeStates({})).find(route => route.id === discovery.id)!;
    expect(afterAlert.nextAwardRefreshAt <= cashDue.toISOString()).toBe(true);
  });

  it("grava 1 snapshot com a menor tarifa quando o adaptador real Travelpayouts devolve o mesmo voo em 2 preços", async () => {
    const row = (price: number) => ({ origin: "GRU", destination: "REC", origin_airport: "GRU", destination_airport: "REC", price,
      airline: "G3", flight_number: 1500, departure_at: "2027-02-10T10:00:00-03:00", transfers: 0, duration_to: 190 });
    const provider = new TravelpayoutsCashProvider({ apiKey: "test-token", now,
      fetcher: async () => new Response(JSON.stringify({ success: true, data: [row(550), row(400)] }), { status: 200 }) });
    const repo = new MemoryMonitoringRepository();
    const finish = vi.spyOn(repo, "finish");
    const report = await new HubSweep({ repo, explorer: provider, now }, config(["GRU"])).run();

    expect(report).toMatchObject({ hubsWithFares: 1, fares: 1, duplicatesDropped: 1, routesWritten: 1, snapshots: 1 });
    const writes = finish.mock.calls.flatMap(([, change]) => change.snapshots);
    expect(writes).toHaveLength(1);
    expect(writes[0].fare).toMatchObject({ kind: "cash", price: { amount: 400 } });
    const [route] = await repo.routeStates({});
    const snapshots = await repo.routeSnapshots(route.id);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].fare).toMatchObject({ price: { amount: 400 }, sourceKey: "GRU|REC|2027-02-10T10:00:00-03:00|G3|G31500|0" });
  });

  it("falha de persistência libera as rotas reivindicadas e não trava o hub por 6h", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    vi.spyOn(repo, "history").mockRejectedValueOnce(new Error("pg down"));
    const source = explorer({ GRU: ok([fare("GRU", "REC", 420), fare("GRU", "LIS", 2890)]) });
    await expect(new HubSweep({ repo, explorer: source, lock, now }, config(["GRU"])).run()).rejects.toThrow("pg down");

    // Rotas não ficaram travadas por 10 min: podem ser reivindicadas na hora.
    const routes = await repo.routeStates({});
    expect(routes).toHaveLength(2);
    const reclaimed = await repo.claimRoutes(routes.map(route => route.id), "other", NOW);
    expect(reclaimed).toHaveLength(2);
    for (const claim of reclaimed) await repo.finish(claim, { snapshots: [], invalidate: [], updates: {} }, NOW);
    expect(routes.every(route => route.lastCashStatus === null)).toBe(true);

    // O hub volta em ~1 min (cooldown curto), não em 6h, e a nova tentativa grava normalmente.
    const retryAt = () => new Date(NOW.getTime() + 2 * 60_000);
    const retry = explorer({ GRU: ok([fare("GRU", "REC", 420)]) });
    const report = await new HubSweep({ repo, explorer: retry, lock, now: retryAt }, config(["GRU"])).run();
    expect(retry.fetchExploreFares).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ hubsSkipped: 0, routesWritten: 1, routesFailed: 0 });

    // Após a gravação bem-sucedida, o cooldown completo passa a valer.
    expect(await lock.tryAcquireRefreshLock("hub-sweep:travelpayouts:GRU", 60, new Date(NOW.getTime() + 3 * 3600_000))).toBe(false);
  });

  it("falha ao gravar uma rota encurta o cooldown do hub e libera o lock da rota", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    const original = repo.finish.bind(repo);
    vi.spyOn(repo, "finish").mockImplementation(async (claim, change, at) => {
      if (claim.destination === "LIS" && change.snapshots.length) throw new Error("upsert falhou");
      return original(claim, change, at);
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const source = explorer({ GRU: ok([fare("GRU", "REC", 420), fare("GRU", "LIS", 2890)]) });
    const report = await new HubSweep({ repo, explorer: source, lock, now }, config(["GRU"])).run();
    errors.mockRestore();

    expect(report).toMatchObject({ routesWritten: 1, routesFailed: 1 });
    const lis = (await repo.routeStates({})).find(route => route.destination === "LIS")!;
    expect(await repo.claimRoutes([lis.id], "other", NOW)).toHaveLength(1);
    expect(await lock.tryAcquireRefreshLock("hub-sweep:travelpayouts:GRU", 60, new Date(NOW.getTime() + 2 * 60_000))).toBe(true);
  });

  it("lease curto durante a execução: o lock do hub não recebe o cooldown de 6h antes da gravação", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    const acquire = vi.spyOn(lock, "tryAcquireRefreshLock");
    const finishLock = vi.spyOn(lock, "finishRefreshLock");
    const ensure = vi.spyOn(repo, "ensureRoutes");
    await new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "REC", 420)]) }), lock, now }, config(["GRU"])).run();

    expect(acquire).toHaveBeenCalledWith("hub-sweep:travelpayouts:GRU", 15 * 60, NOW);
    expect(finishLock).toHaveBeenCalledTimes(1);
    expect(finishLock).toHaveBeenCalledWith("hub-sweep:travelpayouts:GRU", "ok", 6 * 3600, NOW);
    expect(finishLock.mock.invocationCallOrder[0]).toBeGreaterThan(ensure.mock.invocationCallOrder[0]);
  });

  it("falha do lock persistente pula o hub e registra a falha (sem fallback em memória)", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = {
      tryAcquireRefreshLock: vi.fn(async (key: string) => {
        if (key.endsWith(":GRU")) throw new Error("connection refused");
        return true;
      }),
      finishRefreshLock: vi.fn(async () => {}),
    };
    const source = explorer({ GRU: ok([fare("GRU", "REC", 420)]), GIG: ok([fare("GIG", "SSA", 380)]) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const report = await new HubSweep({ repo, explorer: source, lock, now }, config(["GRU", "GIG"])).run();
    errors.mockRestore();

    expect(report.lockFailures).toEqual(["GRU"]);
    expect(source.fetchExploreFares).toHaveBeenCalledTimes(1);
    expect(source.fetchExploreFares).toHaveBeenCalledWith("GIG", undefined, 30, 2);
    expect(report).toMatchObject({ hubsAttempted: 1, routesWritten: 1 });
  });

  it("respeita o lock persistente por hub entre execuções e libera rápido após erro", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    const first = explorer({ GRU: ok([fare("GRU", "REC", 420)]), GIG: failure("UPSTREAM_5XX") });
    await new HubSweep({ repo, explorer: first, lock, now }, config(["GRU", "GIG"])).run();

    const later = () => new Date(NOW.getTime() + 10 * 60_000);
    const second = explorer({ GIG: ok([fare("GIG", "SSA", 380)]) });
    const report = await new HubSweep({ repo, explorer: second, lock, now: later }, config(["GRU", "GIG"])).run();
    expect(report.hubsSkipped).toBe(1);
    expect(second.fetchExploreFares).toHaveBeenCalledTimes(1);
    expect(second.fetchExploreFares).toHaveBeenCalledWith("GIG", undefined, 30, 2);
  });

  it("falha no hook de alertas não interrompe a gravação das demais rotas", async () => {
    const repo = new MemoryMonitoringRepository();
    const source = explorer({ GRU: ok([fare("GRU", "REC", 420), fare("GRU", "LIS", 2890)]) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const report = await new HubSweep({ repo, explorer: source, now, onSnapshotsUpserted: async () => { throw new Error("x"); } },
      config(["GRU"])).run();
    errors.mockRestore();
    expect(report).toMatchObject({ routesWritten: 2, snapshots: 2 });
  });

  it("alerta criado entre claimRoutes() e finish() impede o estacionamento das milhas e deixa o canal pronto", async () => {
    const repo = new MemoryMonitoringRepository();
    const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"],
      departFrom: "2027-02-01", departTo: "2027-02-28", cabins: ["economy"] });
    const claimRoutes = repo.claimRoutes.bind(repo);
    vi.spyOn(repo, "claimRoutes").mockImplementationOnce(async (ids, workerId, at) => {
      const claims = await claimRoutes(ids, workerId, at);
      // Corrida: o claim do sweep viu 0 alertas; o alerta nasce com a rota ainda travada pelo sweep.
      expect(claims.every(claim => claim.activeAlerts === 0)).toBe(true);
      await repo.createAlert("owner-1", draft, at);
      return claims;
    });
    const finish = vi.spyOn(repo, "finish");
    const report = await new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "LIS", 2890)]) }), now },
      config(["GRU"])).run();

    expect(report).toMatchObject({ routesWritten: 1, snapshots: 1, routesLocked: 0 });
    // O sweep ainda pediu o adiamento (snapshot do claim), mas o finish() decidiu pelo estado atual da rota.
    expect(finish.mock.calls[0][1].deferAwardUntil).toBe(new Date(NOW.getTime() + DISCOVERY_AWARD_PARK_MS).toISOString());
    const [route] = await repo.routeStates({});
    expect(route.nextAwardRefreshAt).toBe(NOW.toISOString());
    expect(route.nextAwardRefreshAt.startsWith("2027")).toBe(false);
    expect(route).toMatchObject({ lastAwardStatus: null, awardProviderId: null });

    // Canal de milhas pronto para coleta imediata pelo scheduler (sem esperar 1 ano).
    const [claim] = await repo.claim(50, "worker", NOW);
    expect(claim).toMatchObject({ id: route.id, activeAlerts: 1 });
    expect(claim.nextAwardRefreshAt <= NOW.toISOString()).toBe(true);
  });

  it("rota já travada por outro worker não grava nada e o hub não recebe o cooldown de 6h", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    const [lis] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy", region: "Explorar" }], NOW);
    const [foreign] = await repo.claimRoutes([lis.id], "other-worker", NOW);
    const report = await new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "LIS", 2890)]) }), lock, now },
      config(["GRU"])).run();

    expect(report).toMatchObject({ routesLocked: 1, routesWritten: 0, snapshots: 0, routesFailed: 0 });
    expect(await repo.routeSnapshots(lis.id)).toHaveLength(0);
    // Cooldown curto (~1 min), não 6h: o hub volta assim que o outro worker liberar a rota.
    expect(await lock.tryAcquireRefreshLock("hub-sweep:travelpayouts:GRU", 60, new Date(NOW.getTime() + 2 * 60_000))).toBe(true);
    await repo.finish(foreign, { snapshots: [], invalidate: [], updates: {} }, NOW);
  });

  it("finish() devolvendo null (lock perdido) conta como rota travada e encurta o cooldown do hub", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    vi.spyOn(repo, "finish").mockResolvedValueOnce(null);
    const hook = vi.fn(async () => {});
    const report = await new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "LIS", 2890)]) }), lock, now,
      onSnapshotsUpserted: hook }, config(["GRU"])).run();

    expect(report).toMatchObject({ routesLocked: 1, routesWritten: 0, snapshots: 0, routesFailed: 0 });
    expect(hook).not.toHaveBeenCalled();
    expect(await lock.tryAcquireRefreshLock("hub-sweep:travelpayouts:GRU", 60, new Date(NOW.getTime() + 2 * 60_000))).toBe(true);
  });

  it("rota travada encurta só o cooldown do hub de origem; hubs gravados por completo mantêm 6h", async () => {
    const repo = new MemoryMonitoringRepository();
    const lock = new MemorySharedSearchCache();
    const [lis] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], NOW);
    await repo.claimRoutes([lis.id], "other-worker", NOW);
    const source = explorer({ GRU: ok([fare("GRU", "LIS", 2890), fare("GRU", "REC", 420)]), GIG: ok([fare("GIG", "SSA", 380)]) });
    const report = await new HubSweep({ repo, explorer: source, lock, now }, config(["GRU", "GIG"])).run();

    expect(report).toMatchObject({ routesLocked: 1, routesWritten: 2, snapshots: 2 });
    const retryAt = new Date(NOW.getTime() + 2 * 60_000);
    expect(await lock.tryAcquireRefreshLock("hub-sweep:travelpayouts:GRU", 60, retryAt)).toBe(true);
    expect(await lock.tryAcquireRefreshLock("hub-sweep:travelpayouts:GIG", 60, retryAt)).toBe(false);
  });

  it("rota nova do sweep já nasce com milhas adiadas no ensureRoutes(), mesmo se history() falhar", async () => {
    const repo = new MemoryMonitoringRepository();
    const ensure = vi.spyOn(repo, "ensureRoutes");
    vi.spyOn(repo, "history").mockRejectedValueOnce(new Error("pg down"));
    await expect(new HubSweep({ repo, explorer: explorer({ GRU: ok([fare("GRU", "LIS", 2890)]) }), now }, config(["GRU"])).run())
      .rejects.toThrow("pg down");

    const parked = new Date(NOW.getTime() + DISCOVERY_AWARD_PARK_MS);
    expect(ensure).toHaveBeenCalledWith(expect.any(Array), NOW, { deferAwardUntil: parked });
    const [route] = await repo.routeStates({});
    expect(route).toMatchObject({ destination: "LIS", nextAwardRefreshAt: parked.toISOString(), lastAwardStatus: null });

    // O scheduler só reivindica a rota pelo canal de dinheiro: o de milhas não está vencido.
    const later = new Date(NOW.getTime() + 3600_000);
    const claims = await repo.claim(50, "worker", later);
    expect(claims.map(claim => claim.id)).toEqual([route.id]);
    expect(claims[0].nextAwardRefreshAt > later.toISOString()).toBe(true);
  });

  it("ensureRoutes({ deferAwardUntil }) só vale para rotas novas; curadas/existentes ficam intactas", async () => {
    const repo = new MemoryMonitoringRepository();
    const [curated] = await repo.ensureRoutes([{ origin: "GRU", destination: "REC", cabin: "economy", region: "Brasil" }], NOW);
    const defer = new Date(NOW.getTime() + DISCOVERY_AWARD_PARK_MS);
    const [existing, created] = await repo.ensureRoutes([
      { origin: "GRU", destination: "REC", cabin: "economy", region: "Explorar" },
      { origin: "GRU", destination: "LIS", cabin: "economy", region: "Explorar" },
    ], NOW, { deferAwardUntil: defer });
    expect(existing).toMatchObject({ id: curated.id, region: "Brasil", nextAwardRefreshAt: NOW.toISOString() });
    expect(created).toMatchObject({ nextAwardRefreshAt: defer.toISOString(), nextCashRefreshAt: NOW.toISOString() });
    // Retrocompatível: sem opção, nasce vencida em `now`.
    const [plain] = await repo.ensureRoutes([{ origin: "GIG", destination: "SSA", cabin: "economy" }], NOW);
    expect(plain.nextAwardRefreshAt).toBe(NOW.toISOString());
  });

  it("não faz nenhuma chamada quando desabilitado", async () => {
    const source = explorer({});
    const report = await new HubSweep({ repo: new MemoryMonitoringRepository(), explorer: source, now },
      { ...config(["GRU"]), enabled: false }).run();
    expect(report.hubsAttempted).toBe(0);
    expect(source.fetchExploreFares).not.toHaveBeenCalled();
  });
});

describe("hubSweepConfig", () => {
  it("habilita por padrão só com Travelpayouts e lista os 14 hubs", () => {
    expect(hubSweepConfig({}, true)).toEqual({ enabled: true, hubs: BRAZIL_HUBS, limit: 30, intervalSeconds: 21600 });
    expect(BRAZIL_HUBS).toHaveLength(14);
    expect(hubSweepConfig({}, false).enabled).toBe(false);
    expect(hubSweepConfig({ TRAVELPAYOUTS_HUB_SWEEP_ENABLED: "false" }, true).enabled).toBe(false);
    expect(hubSweepConfig({ TRAVELPAYOUTS_HUB_SWEEP_ENABLED: "true" }, false).enabled).toBe(false);
  });

  it("aplica limites seguros às variáveis numéricas", () => {
    expect(hubSweepConfig({ TRAVELPAYOUTS_HUB_SWEEP_LIMIT: "12" }, true).limit).toBe(12);
    expect(hubSweepConfig({ TRAVELPAYOUTS_HUB_SWEEP_LIMIT: "999" }, true).limit).toBe(30);
    expect(hubSweepConfig({ TRAVELPAYOUTS_HUB_SWEEP_LIMIT: "-3" }, true).limit).toBe(30);
    expect(hubSweepConfig({ TRAVELPAYOUTS_HUB_SWEEP_INTERVAL_SEC: "60" }, true).intervalSeconds).toBe(900);
  });
});

describe("dedupeFaresByFingerprint", () => {
  it("mantém a menor tarifa, ordena por fingerprint e conta descartes", () => {
    const a = fare("GRU", "REC", 500);
    const b = fare("GRU", "REC", 410);
    const c = fare("GIG", "SSA", 300);
    const { fares, dropped } = dedupeFaresByFingerprint([a, b, c]);
    expect(dropped).toBe(1);
    expect(fares.map(item => item.fare.price.amount).sort()).toEqual([300, 410]);
    expect(fares.map(item => item.fingerprint)).toEqual([...fares.map(item => item.fingerprint)].sort());
  });

  const award = (miles: number, taxes?: { amount: number; currency: string }, observedAt = NOW.toISOString()): NormalizedAwardFare => ({
    kind: "award", providerId: "seats_aero", sourceKey: "GRU|LIS|2027-03-10|TP", origin: "GRU", destination: "LIS",
    departDate: "2027-03-10", cabin: "business", program: "smiles", miles, taxes, operatingCarriers: ["TP"], flightNumbers: [],
    availability: "cached", isSynthetic: false, observedAt,
  });

  it("awards: menos milhas vence; empate de milhas escolhe a menor taxa na mesma moeda", () => {
    const { fares, dropped } = dedupeFaresByFingerprint([
      award(70000, { amount: 300, currency: "BRL" }),
      award(70000, { amount: 180, currency: "BRL" }),
      award(90000, { amount: 10, currency: "BRL" }),
    ]);
    expect(dropped).toBe(2);
    expect(fares[0].fare).toMatchObject({ miles: 70000, taxes: { amount: 180 } });
  });

  it("nunca compara moedas diferentes diretamente: sem PTAX vence a observação mais recente", () => {
    const older = fare("GRU", "LIS", 100, { price: { amount: 100, currency: "USD" }, observedAt: "2026-12-11T10:00:00.000Z" });
    const newer = fare("GRU", "LIS", 900, { price: { amount: 900, currency: "BRL" } });
    expect(isPreferredOffer(newer, older)).toBe(true);
    expect(isPreferredOffer(older, newer)).toBe(false);
    expect(dedupeFaresByFingerprint([older, newer]).fares[0].fare.price).toEqual({ amount: 900, currency: "BRL" });
    // Taxas de award em moedas diferentes também não são comparadas.
    const usdTaxes = award(70000, { amount: 50, currency: "USD" }, "2026-12-11T10:00:00.000Z");
    const brlTaxes = award(70000, { amount: 400, currency: "BRL" });
    expect(isPreferredOffer(brlTaxes, usdTaxes)).toBe(true);
  });
});
