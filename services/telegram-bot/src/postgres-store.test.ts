import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../../scripts/migrate";
import { PostgresMonitoringRepository } from "../../../src/core/db/postgresRepo";
import { parseOffline } from "./parser";
import { PostgresBotStore } from "./postgres-store";
import { pairingToken } from "./store";

const url = process.env.DATABASE_URL_TEST;
describe.skipIf(!url)("Persistência do Telegram em PostgreSQL", () => {
  const schema = "tv_tg_" + randomBytes(6).toString("hex");
  const role = schema + "_api";
  const owner = "01234567-1234-4321-8123-123456789abc";
  const otherOwner = "a3a72140-986e-4918-88fe-dc4ac4a96246";
  const now = new Date("2026-11-26T12:00:00Z");
  let admin: Pool;
  let restricted: Pool;
  let worker: Pool;
  let repo: PostgresMonitoringRepository;
  let store: PostgresBotStore;

  beforeAll(async () => {
    function scopedUrl(options: string) {
      const scoped = new URL(url!);
      scoped.searchParams.set("options", "-c search_path=" + schema + ",public" + options);
      return scoped.href;
    }
    const workerUrl = scopedUrl("");
    const apiUrl = scopedUrl(" -c role=" + role);
    admin = new Pool({ connectionString: url });
    await admin.query("CREATE SCHEMA " + schema);
    await admin.query("CREATE ROLE " + role + " NOLOGIN");
    await admin.query("GRANT " + role + " TO CURRENT_USER");
    worker = new Pool({ connectionString: workerUrl });
    restricted = new Pool({ connectionString: apiUrl });
    repo = new PostgresMonitoringRepository(restricted, worker);
    store = new PostgresBotStore({ NODE_ENV: "test", DATABASE_URL: apiUrl, DATABASE_WORKER_URL: workerUrl });
    const files = ["0001_initial_v2.sql", "0002_telegram_alert_drafts.sql"];
    await runMigrations(worker, await Promise.all(files.map(async name => ({
      name, sql: await readFile("db/migrations/" + name, "utf8"),
    }))));
    await admin.query("GRANT USAGE ON SCHEMA " + schema + " TO " + role);
    await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA " + schema + " TO " + role);
    await admin.query("GRANT USAGE ON ALL SEQUENCES IN SCHEMA " + schema + " TO " + role);
  }, 20_000);

  afterAll(async () => {
    await store?.close();
    await repo?.close();
    if (admin) {
      await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
      await admin.query("DROP ROLE IF EXISTS " + role);
      await admin.end();
    }
  }, 20_000);

  it("consome o hash apenas uma vez, isola rascunhos e ativa de forma idempotente", async () => {
    const { hash, expiresAt } = pairingToken(now);
    await store.issue(owner, hash, expiresAt);
    expect(await store.findChat("123")).toBeNull();
    expect(await store.pairingOwner(hash, expiresAt)).toBeNull();
    expect(await store.pairingOwner(hash, now)).toBe(owner);
    expect(await store.accept(otherOwner, "999", now, hash)).toBe(false);
    const results = await Promise.all([store.accept(owner, "123", now, hash), store.accept(owner, "124", now, hash)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.pairingOwner(hash, now)).toBeNull();
    const link = await store.findChat(results[0] ? "123" : "124");
    expect(link).toMatchObject({ status: "linked", ownerId: owner });
    const draft = parseOffline("GRU para LIS em março de 2027", now)!;
    const id = await store.saveDraft(link!, draft, now);
    expect(id).toBeTruthy();
    expect(await store.readDraft({ ...link!, ownerId: otherOwner }, id!, now)).toBeNull();
    expect((await restricted.query("SELECT id FROM telegram_alert_drafts")).rows).toEqual([]);
    const activation = { publicId: id!, telegramLinkId: link!.id };
    const rules = await Promise.all([repo.createAlert(owner, draft, now, activation), repo.createAlert(owner, draft, now, activation)]);
    expect(rules.map(rule => rule.publicId)).toEqual([id, id]);
    expect((await repo.listAlerts(owner, 10)).items).toHaveLength(1);
    const abandoned = await store.saveDraft(link!, draft, now);
    expect(abandoned).toBeTruthy();
    await store.revoke(link!);
    expect(await store.findChat(link!.chatId!)).toMatchObject({ status: "revoked" });
    expect(await store.unlink(owner, link!)).toBe(true);
    expect((await repo.listAlerts(owner, 10)).items).toHaveLength(0);
    expect((await worker.query("SELECT id FROM telegram_alert_drafts")).rows).toEqual([]);
  });
});
