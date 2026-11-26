import { Pool, type PoolClient } from "pg";
import { parsedAlertDraftSchema, type ParsedAlertDraft } from "../../../src/core/contracts";
import { requireWorkerUrl, verifyWorkerRole } from "../../../src/core/db/workerRole";
import { consentWindow, type BotStore, type ChatLink } from "./store";

export class PostgresBotStore implements BotStore {
  private readonly api: Pool;
  private readonly lookup: Pool;

  constructor(env: NodeJS.ProcessEnv) {
    const workerUrl = requireWorkerUrl(env);
    const options = { max: 2, connectionTimeoutMillis: 5000 };
    this.api = new Pool({ ...options, connectionString: env.DATABASE_URL });
    this.lookup = new Pool({ ...options, connectionString: workerUrl, statement_timeout: 5000 });
    for (const pool of [this.api, this.lookup]) {
      pool.on("error", () => console.error("Conexão PostgreSQL ociosa do bot encerrada."));
    }
  }

  verifyWorkerRole() { return verifyWorkerRole(this.lookup); }

  async close() { await Promise.all([this.api.end(), this.lookup.end()]); }

  private async scoped<T>(ownerId: string, action: (db: PoolClient) => Promise<T>, serialize = false) {
    const db = await this.api.connect();
    let broken = false;
    try {
      await db.query("BEGIN");
      await db.query("SELECT set_config('app.current_owner_id', $1, true), set_config('statement_timeout', '5s', true), set_config('lock_timeout', '2s', true)", [ownerId]);
      if (serialize) await db.query("SELECT pg_advisory_xact_lock(hashtext('travel-vision:telegram'), hashtext($1))", [ownerId]);
      const result = await action(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      try { await db.query("ROLLBACK"); }
      catch { broken = true; }
      throw error;
    } finally {
      db.release(broken);
    }
  }

  async issue(ownerId: string, hash: string, expiresAt: Date) {
    await this.scoped(ownerId, async db => {
      await db.query("UPDATE telegram_links SET link_token_hash = NULL, link_token_expires_at = NULL WHERE owner_id = $1 AND link_token_hash IS NOT NULL", [ownerId]);
      // Use the parent already referenced by Phase 2 alerts whenever possible.
      const result = await db.query(
        "UPDATE telegram_links SET link_token_hash = $2, link_token_expires_at = $3 WHERE id = ("
        + "SELECT id FROM telegram_links WHERE owner_id = $1 ORDER BY (status = 'linked') DESC, (status = 'pending') DESC, id LIMIT 1)",
        [ownerId, hash, expiresAt]);
      if (!result.rowCount) await db.query(
        "INSERT INTO telegram_links (owner_id, link_token_hash, link_token_expires_at) VALUES ($1, $2, $3)", [ownerId, hash, expiresAt]);
    }, true);
  }

  async pairingOwner(hash: string, now: Date) {
    await this.verifyWorkerRole();
    const { rows: [row] } = await this.lookup.query<{ ownerId: string }>(
      'SELECT owner_id AS "ownerId" FROM telegram_links WHERE link_token_hash = $1 AND link_token_expires_at > $2', [hash, now]);
    return row?.ownerId ?? null;
  }

  async accept(ownerId: string, chatId: string, now: Date, hash?: string) {
    try {
      return await this.scoped(ownerId, async db => {
        if (hash) {
          const result = await db.query("UPDATE telegram_links SET status = 'linked', telegram_chat_id = $2,"
            + " telegram_username = NULL, consent_accepted_at = $3, link_token_hash = NULL, link_token_expires_at = NULL"
            + " WHERE owner_id = $1 AND link_token_hash = $4 AND link_token_expires_at > $3"
            + " AND (status <> 'linked' OR telegram_chat_id = $2)", [ownerId, chatId, now, hash]);
          return Boolean(result.rowCount);
        }
        // Standalone owners originate in the bot. Re-consent may reactivate a revoked link for the same chat.
        const updated = await db.query("UPDATE telegram_links SET status = 'linked', consent_accepted_at = $3"
          + " WHERE id = (SELECT id FROM telegram_links WHERE owner_id = $1 AND telegram_chat_id = $2"
          + " ORDER BY (status = 'linked') DESC, id LIMIT 1)", [ownerId, chatId, now]);
        if (updated.rowCount) return true;
        const result = await db.query("INSERT INTO telegram_links (owner_id, status, telegram_chat_id, consent_accepted_at)"
          + " SELECT $1, 'linked', $2, $3 WHERE NOT EXISTS (SELECT 1 FROM telegram_links WHERE owner_id = $1)"
          + " ON CONFLICT (telegram_chat_id) WHERE telegram_chat_id IS NOT NULL DO NOTHING", [ownerId, chatId, now]);
        return Boolean(result.rowCount);
      }, true);
    } catch (error) {
      if (error && typeof error === "object" && "constraint" in error
        && (error.constraint === "telegram_links_known_chat_uidx" || error.constraint === "telegram_links_active_chat_uidx")) return false;
      throw error;
    }
  }

  async findChat(chatId: string) {
    await this.verifyWorkerRole();
    const { rows: [row] } = await this.lookup.query<ChatLink>(
      'SELECT id::text, owner_id AS "ownerId", status, telegram_chat_id::text AS "chatId" FROM telegram_links'
      + " WHERE telegram_chat_id = $1 AND (status = 'linked' OR status = 'revoked')"
      + " ORDER BY (status = 'linked') DESC, updated_at DESC, id LIMIT 1", [chatId]);
    return row ?? null;
  }

  async revoke(link: ChatLink) {
    await this.scoped(link.ownerId, async db => {
      await db.query("UPDATE telegram_links SET status = 'revoked', telegram_username = NULL"
        + " WHERE id = $1 AND owner_id = $2 AND telegram_chat_id = $3 AND status = 'linked'", [link.id, link.ownerId, link.chatId]);
    });
  }

  async unlink(ownerId: string, chat?: ChatLink) {
    return this.scoped(ownerId, async db => {
      if (chat) {
        const guard = await db.query("SELECT 1 FROM telegram_links WHERE owner_id = $1 AND id = $2 AND telegram_chat_id = $3 FOR UPDATE",
          [ownerId, chat.id, chat.chatId]);
        if (!guard.rowCount) return false;
      }
      const deleted = await db.query("DELETE FROM telegram_links WHERE owner_id = $1", [ownerId]);
      return Boolean(deleted.rowCount);
    }, true);
  }

  async saveDraft(link: ChatLink, draft: ParsedAlertDraft, now: Date) {
    return this.scoped(link.ownerId, async db => {
      await db.query("DELETE FROM telegram_alert_drafts WHERE telegram_link_id = $1 AND owner_id = $2 AND expires_at <= $3",
        [link.id, link.ownerId, now]);
      const { rows: [row] } = await db.query<{ id: string }>(
        "INSERT INTO telegram_alert_drafts (telegram_link_id, owner_id, preferences, expires_at)"
        + " SELECT id, owner_id, $3, $4 FROM telegram_links WHERE id = $1 AND owner_id = $2 AND status = 'linked' RETURNING id",
        [link.id, link.ownerId, JSON.stringify(draft), new Date(now.getTime() + consentWindow)]);
      return row?.id ?? null;
    }, true);
  }

  async readDraft(link: ChatLink, id: string, now: Date) {
    return this.scoped(link.ownerId, async db => {
      const { rows: [row] } = await db.query<{ preferences: unknown }>(
        "SELECT preferences FROM telegram_alert_drafts WHERE id = $1 AND telegram_link_id = $2 AND owner_id = $3 AND expires_at > $4",
        [id, link.id, link.ownerId, now]);
      return row ? parsedAlertDraftSchema.parse(row.preferences) : null;
    });
  }

  async cancelDraft(link: ChatLink, id: string) {
    return this.scoped(link.ownerId, async db => Boolean((await db.query(
      "DELETE FROM telegram_alert_drafts WHERE id = $1 AND telegram_link_id = $2 AND owner_id = $3",
      [id, link.id, link.ownerId])).rowCount));
  }
}
