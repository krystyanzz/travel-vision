import { readdir, readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsedAlertDraftSchema } from "../contracts";
import { MockFlightProvider } from "../providers/mock/mockFlightProvider";
import { MonitoringWorker } from "../scheduler/worker";
import { PostgresMonitoringRepository } from "./postgresRepo";
import { runMigrations } from "../../../scripts/migrate";
import { evaluateAlertsForSnapshots } from "../alerts/dedupe";
import { DealScoringEngine } from "../cpm/engine";

const url = process.env.DATABASE_URL_TEST;
describe.skipIf(!url)("PostgreSQL monitoring repository", () => {
  const schema = "tv_test_" + randomBytes(6).toString("hex");
  const role = schema + "_api";
  const now = new Date("2027-03-10T03:00:00Z");
  let admin: Pool;
  let repo: PostgresMonitoringRepository;
  let restricted: Pool;
  const firstOwner = "a3a72140-986e-4918-88fe-dc4ac4a96246";
  const secondOwner = "19c4f449-b702-402a-a70f-5a88048793f3";

  beforeAll(async () => {
    admin = new Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    await admin.query(`CREATE ROLE ${role} NOLOGIN`);
    await admin.query(`GRANT ${role} TO CURRENT_USER`);
    restricted = new Pool({ connectionString: url, options: `-c search_path=${schema},public -c role=${role}` });
    repo = new PostgresMonitoringRepository(restricted, pool);
    const names = (await readdir("db/migrations")).filter(name => name.endsWith(".sql"));
    const migrations = await Promise.all(names.map(async name => ({ name, sql: await readFile("db/migrations/" + name, "utf8") })));
    await runMigrations(pool, migrations);
    await runMigrations(pool, migrations);
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
    await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
    await admin.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${schema} TO ${role}`);
  });

  afterAll(async () => {
    await repo?.close();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS ${role}`);
      await admin.end();
    }
  });

  it("claims concurrently, fences orphaned writes and paginates cached snapshots", async () => {
    const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "business" }], now);
    expect(await repo.prioritizeRoutes([route.id, "99999"], now, "cash")).toBe(true);
    expect(await repo.routeStates({})).toHaveLength(1);
    expect((await restricted.query("SELECT search_hits_24h, depart_from, depart_to FROM routes")).rows[0])
      .toMatchObject({ search_hits_24h: 1, depart_from: null, depart_to: null });
    const claims = await Promise.all([repo.claim(1, "first", now), repo.claim(1, "second", now)]);
    expect(claims.flat()).toHaveLength(1);
    const later = new Date(now.getTime() + 11 * 60_000);
    const clock = () => later;
    await new MonitoringWorker(repo, new MockFlightProvider({}, clock), { now: clock, horizonDays: 1 }).runOnce();
    expect(await repo.finish(claims.flat()[0], { snapshots: [], updates: {}, invalidate: [] }, later)).toBeNull();
    expect(await repo.routeSnapshots(route.id)).toHaveLength(6);
    const query = { today: "2027-03-10", mode: "both", synthetic: true, limit: 1 } as const;
    const [first, second] = await repo.listSnapshots(query);
    const [after] = await repo.listSnapshots({ ...query, cursor: first.scoring.dealScore.total + ":" + first.id });
    expect(after.id).toBe(second.id);
  });

  it("claims targeted routes and filters award seats with parameterized SQL", async () => {
    const [route] = await repo.ensureRoutes([{ origin: "CWB", destination: "MAD", cabin: "first" }], now);
    const claims = await repo.claimRoutes([route.id], "on-demand", now);
    expect(claims.map(claim => claim.id)).toEqual([route.id]);
    expect(await repo.claimRoutes([route.id], "again", now)).toEqual([]);
    const engine = new DealScoringEngine(() => now);
    const fares = [1, 3].map(seats => ({ kind: "award" as const, providerId: "seats_aero", sourceKey: "s" + seats,
      origin: "CWB", destination: "MAD", departDate: "2027-03-20", cabin: "first" as const, program: "avios",
      miles: 60000 + seats, operatingCarriers: [], flightNumbers: [], seatsAvailable: seats, availability: "cached" as const,
      isSynthetic: false, observedAt: now.toISOString() }));
    await repo.finish(claims[0], { invalidate: [], updates: {}, snapshots: fares.map(fare => ({ routeId: route.id,
      fingerprint: "seats-" + fare.sourceKey, fare, scoring: engine.evaluate({ fare }),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString() })) }, now);
    const rows = await repo.listSnapshots({ today: "2027-03-10", mode: "award", synthetic: false, limit: 10,
      origins: ["CWB"], minSeats: 2 });
    expect(rows.map(row => row.fare.seatsAvailable)).toEqual([3]);
  });

  it("parks discovery awards atomically: new routes are born deferred and an alert created mid-claim wins", async () => {
    const raceOwner = "7d3f0c52-2a8e-4c1b-9a51-3f2b1c6e8d40";
    const park = new Date(now.getTime() + 365 * 86_400_000);
    const created = await repo.ensureRoutes([
      { origin: "BSB", destination: "OPO", cabin: "economy", region: "Explorar" },
      { origin: "BSB", destination: "FCO", cabin: "economy", region: "Explorar" },
    ], now, { deferAwardUntil: park });
    const born = created.find(r => r.destination === "OPO")!;
    const plain = created.find(r => r.destination === "FCO")!;
    expect(born.nextAwardRefreshAt).toBe(park.toISOString());
    // Existing rows are untouched by the option (ON CONFLICT keeps next_award_refresh_at).
    const [again] = await repo.ensureRoutes([{ origin: "BSB", destination: "OPO", cabin: "economy" }], now);
    expect(again.nextAwardRefreshAt).toBe(park.toISOString());

    // Alert created between claimRoutes() and finish(): finish must not park the award channel or drop activeAlerts.
    const [claim] = await repo.claimRoutes([born.id], "hub-sweep", now);
    expect(claim.activeAlerts).toBe(0);
    await repo.createAlert(raceOwner, parsedAlertDraftSchema.parse({ name: "Porto", originIatas: ["BSB"], destinationIatas: ["OPO"],
      departFrom: "2027-04-01", departTo: "2027-04-30", cabins: ["economy"] }), now);
    expect(await repo.finish(claim, { snapshots: [], invalidate: [], updates: {}, deferAwardUntil: park.toISOString() }, now))
      .toEqual([]);
    const [raced] = await repo.routeStates({ origins: ["BSB"], destinations: ["OPO"] });
    expect(raced.nextAwardRefreshAt).toBe(now.toISOString());
    expect(raced.activeAlerts).toBeGreaterThanOrEqual(1);

    // Without an alert the deferral still applies.
    const [quiet] = await repo.claimRoutes([plain.id], "hub-sweep", now);
    await repo.finish(quiet, { snapshots: [], invalidate: [], updates: {}, deferAwardUntil: park.toISOString() }, now);
    const [parked] = await repo.routeStates({ origins: ["BSB"], destinations: ["FCO"] });
    expect(parked.nextAwardRefreshAt).toBe(park.toISOString());
  });

  it("isolates owners and cascades a Telegram unlink", async () => {
    const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"],
      departFrom: "2027-03-10", departTo: "2027-03-31", cabins: ["business"] });
    const rule = await repo.createAlert(firstOwner, draft, now);
    const second = await repo.createAlert(secondOwner, { ...draft, departFrom: "2027-03-01", departTo: "2027-04-30" }, now);
    const readWindow = async () => (await repo.routeStates({ origins: ["GRU"], destinations: ["LIS"], cabin: "business" }))[0];
    expect(await readWindow()).toMatchObject({ departFrom: "2027-03-01", departTo: "2027-04-30" });
    await repo.patchAlert(secondOwner, second.publicId, { isActive: false }, now);
    expect(await readWindow()).toMatchObject({ departFrom: draft.departFrom, departTo: draft.departTo });
    await repo.deleteAlert(secondOwner, second.publicId);
    expect((await restricted.query("SELECT count(*)::integer AS total FROM alert_rules")).rows[0].total).toBe(0);
    expect((await repo.listAlerts(secondOwner, 5)).items).toEqual([]);
    expect(await repo.deleteAlert(secondOwner, rule.publicId)).toBe(false);
    await repo.linkTelegram(firstOwner, { chatId: "123", consentAcceptedAt: now.toISOString() });
    expect(await repo.unlinkTelegram(firstOwner)).toBe(true);
    expect((await repo.listAlerts(firstOwner, 5)).items).toEqual([]);
    expect((await readWindow()).departFrom).toBeUndefined();
    expect((await readWindow()).departTo).toBeUndefined();
  });

  it("serializes the active alert cap under RLS", async () => {
    const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"],
      departFrom: "2027-03-10", departTo: "2027-03-31" });
    const results = await Promise.allSettled(Array.from({ length: 11 }, () => repo.createAlert(secondOwner, draft, now)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(10);
    expect(results).toContainEqual({ status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining("10") }) });
    await repo.unlinkTelegram(secondOwner);
  });

  it("reserves at most one notification concurrently under the same daily quota", async () => {
    const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["GIG"], destinationIatas: ["LIS"],
      departFrom: "2027-03-10", departTo: "2027-03-31", cabins: ["business"], minDealScore: 0, mode: "award" });
    await repo.createAlert(firstOwner, draft, now);
    await repo.linkTelegram(firstOwner, { chatId: "456", consentAcceptedAt: now.toISOString(), maxAlertsPerDay: 1 });
    const nowFn = () => now;
    await new MonitoringWorker(repo, new MockFlightProvider({}, nowFn), { now: nowFn }).runOnce();
    const [route] = await repo.routeStates({ origins: ["GIG"], destinations: ["LIS"], cabin: "business" });
    const rows = await repo.routeSnapshots(route.id);
    const results = await Promise.all([evaluateAlertsForSnapshots(rows, repo, now), evaluateAlertsForSnapshots(rows, repo, now)]);
    expect(results.flat()).toHaveLength(1);
    const [reserved] = results.flat();
    await admin.query(`UPDATE ${schema}.sent_notifications SET next_attempt_at = NULL WHERE id = $1`, [reserved.id]);
    expect(await repo.claimNotificationRetries(new Date(+now + 119_000), 1)).toEqual([]);
    const [recovered] = await repo.claimNotificationRetries(new Date(+now + 120_000), 1);
    expect(recovered.record.attempt).toBe(2);
    const retryAt = new Date(now.getTime() + 180_000);
    await repo.markNotification(firstOwner, reserved.id, "failed", now, { attempt: 2, retryAt });
    expect(await repo.claimNotificationRetries(now, 1)).toEqual([]);
    const retries = (await Promise.all([repo.claimNotificationRetries(retryAt, 1),
      repo.claimNotificationRetries(retryAt, 1)])).flat();
    expect(retries).toHaveLength(1);
    expect(retries[0].record).toMatchObject({ id: reserved.id, attempt: 3, taxesBrl: reserved.taxesBrl });
    expect(retries[0].snapshot.id).toBe(reserved.fareSnapshotId);
    expect(await repo.markNotification(firstOwner, reserved.id, "sent", retryAt, { attempt: 1 })).toBe(false);
    expect(await repo.markNotification(firstOwner, reserved.id, "sent", retryAt, { attempt: 3 })).toBe(true);
    await repo.unlinkTelegram(firstOwner);
    expect(await evaluateAlertsForSnapshots(rows, repo, now)).toEqual([]);
  });
});
