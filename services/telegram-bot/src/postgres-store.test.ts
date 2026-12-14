import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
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
    const files = (await readdir("db/migrations")).filter(name => name.endsWith(".sql"));
    await runMigrations(worker, await Promise.all(files.map(async name => ({
      name, sql: await readFile("db/migrations/" + name, "utf8"),
    }))));
    await worker.query(await readFile("db/migrations/0007_telegram_ephemeral.sql", "utf8"));
    await admin.query("GRANT USAGE ON SCHEMA " + schema + " TO " + role);
    await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA " + schema + " TO " + role);
    await worker.query("CREATE POLICY reports_test ON community_award_reports FOR ALL TO " + role + " USING (true) WITH CHECK (true)");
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

  it("compartilha deduplicação, limites e consumo entre pools", async () => {
    const { TelegramState } = await import("./state");
    const other = new TelegramState(worker);
    const key = "webhook:test";
    const lease = await store.state.claim(key, now);
    expect(await other.claim(key, now)).toBe("busy");
    await store.state.finish(key, lease, true, now);
    expect(await other.claim(key, now)).toBe("done");
    expect(await store.state.hit("chat:1", now, 60000)).toBe(1);
    expect(await other.hit("chat:1", now, 60000)).toBe(2);
    await other.challenge("111", "nonce", now);
    const consumed = await Promise.all([store.state.consume("111", now, "nonce"), other.consume("111", now, "nonce")]);
    expect(consumed.filter(Boolean)).toHaveLength(1);
  });

  it("isola /esquecer de vínculo revogado e impede trocar o chat sem apagar", async () => {
    await store.accept(otherOwner, "310", now);
    const old = (await store.findChat("310"))!;
    await store.revoke(old);
    const token = pairingToken(now);
    await store.issue(otherOwner, token.hash, token.expiresAt);
    expect(await store.accept(otherOwner, "311", now, token.hash)).toBe(false);
    // Estado legado com dois vínculos do mesmo titular.
    await worker.query(`INSERT INTO telegram_links (owner_id, telegram_chat_id, status, consent_accepted_at)
      VALUES ($1, $2, 'linked', $3)`, [otherOwner, "311", now]);
    const rule = await repo.createAlert(otherOwner, parseOffline("GRU para LIS em março de 2027", now)!, now);
    expect(await repo.patchAlert(otherOwner, rule.publicId, { isActive: false }, now, old.id)).toBeNull();
    expect(await repo.deleteAlert(otherOwner, rule.publicId, old.id)).toBe(false);
    expect(await store.unlink(otherOwner, old)).toBe(true);
    expect((await store.findChat("311"))?.status).toBe("linked");
    expect((await repo.listAlerts(otherOwner, 10)).items[0].id).toBe(rule.id);
    await store.unlink(otherOwner);
  });

  it("exclui relatos no unlink e recusa submissão com vínculo já apagado", async () => {
    const current = new Date();
    await store.accept(otherOwner, "320", current);
    const link = (await store.findChat("320"))!;
    const { parseViCommand } = await import("./vi");
    const date = new Date(+current + 7 * 86400_000).toISOString().slice(0, 10);
    const parsed = parseViCommand("GRU LIS " + date + " smiles 55k", current);
    if (!parsed.ok) throw new Error("Relato inválido");
    await store.saveReport(link, parsed.input, current);
    expect((await worker.query("SELECT id FROM community_award_reports")).rowCount).toBe(1);
    expect(await store.unlink(otherOwner)).toBe(true);
    expect((await worker.query("SELECT id FROM community_award_reports")).rowCount).toBe(0);
    await expect(store.saveReport(link, parsed.input, current)).rejects.toThrow();
  });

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
