import { createHmac, randomUUID } from "node:crypto";
import type { Pool } from "pg";

type Entry = { value: string; hits: number; expires: number };

// O mesmo protocolo atende polling local e lambdas concorrentes. Nenhum texto de conversa é persistido.
export class TelegramState {
  private readonly entries = new Map<string, Entry>();
  private cleanupAt = 0;

  constructor(private readonly db?: Pick<Pool, "query">, private readonly secret = "local") {}

  private key(input: string) {
    return createHmac("sha256", this.secret).update("telegram-state:" + input).digest("hex");
  }

  private async prune(now: Date) {
    if (+now < this.cleanupAt) return;
    this.cleanupAt = +now + 60_000;
    try {
      if (this.db) {
        await this.db.query(`DELETE FROM telegram_ephemeral WHERE key_hash IN (
          SELECT key_hash FROM telegram_ephemeral WHERE expires_at <= $1 ORDER BY expires_at LIMIT 5000
          FOR UPDATE SKIP LOCKED)`, [now]);
      } else {
        for (const [key, entry] of this.entries) if (entry.expires <= +now) this.entries.delete(key);
      }
    } catch {
      // Limpeza é melhor esforço e não deve derrubar o webhook nem o rate-limit.
    }
  }

  async claim(input: string, now: Date): Promise<string> {
    await this.prune(now);
    const key = this.key("update:" + input);
    const lease = randomUUID();
    const expires = new Date(+now + 120_000);
    if (!this.db) {
      const old = this.entries.get(key);
      if (old && old.expires > +now) return old.value === "done" ? "done" : "busy";
      this.entries.set(key, { value: lease, expires: +expires, hits: 1 });
      return lease;
    }
    const { rows } = await this.db.query<{ value_hash: string }>(`
      INSERT INTO telegram_ephemeral AS e (key_hash, value_hash, expires_at) VALUES ($1, $2, $3)
      ON CONFLICT (key_hash) DO UPDATE SET
        value_hash = CASE WHEN e.expires_at <= $4 THEN EXCLUDED.value_hash ELSE e.value_hash END,
        expires_at = CASE WHEN e.expires_at <= $4 THEN EXCLUDED.expires_at ELSE e.expires_at END
      RETURNING value_hash`, [key, lease, expires, now]);
    const value = rows[0].value_hash;
    return value === lease || value === "done" ? value : "busy";
  }

  async finish(input: string, lease: string, done: boolean, now: Date) {
    const key = this.key("update:" + input);
    const expires = new Date(+now + 24 * 3600_000);
    if (this.db) {
      if (done) await this.db.query(`UPDATE telegram_ephemeral SET value_hash = 'done', expires_at = $3
        WHERE key_hash = $1 AND value_hash = $2`, [key, lease, expires]);
      else await this.db.query("DELETE FROM telegram_ephemeral WHERE key_hash = $1 AND value_hash = $2", [key, lease]);
    } else if (this.entries.get(key)?.value === lease) {
      if (done) this.entries.set(key, { value: "done", hits: 1, expires: +expires });
      else this.entries.delete(key);
    }
  }

  async hit(input: string, now: Date, windowMs: number) {
    await this.prune(now);
    const key = this.key("limit:" + input);
    const expires = new Date(+now + windowMs);
    if (this.db) {
      const { rows } = await this.db.query<{ hits: number }>(`
        INSERT INTO telegram_ephemeral AS e (key_hash, value_hash, expires_at) VALUES ($1, '', $2)
        ON CONFLICT (key_hash) DO UPDATE SET hits = CASE WHEN e.expires_at <= $3 THEN 1 ELSE e.hits + 1 END,
          expires_at = CASE WHEN e.expires_at <= $3 THEN EXCLUDED.expires_at ELSE e.expires_at END RETURNING hits`,
        [key, expires, now]);
      return rows[0].hits;
    }
    const old = this.entries.get(key);
    if (old && old.expires > +now) return ++old.hits;
    this.entries.set(key, { value: "", hits: 1, expires: +expires });
    return 1;
  }

  async challenge(chat: string, digest: string, now: Date) {
    const key = this.key("consent:" + chat);
    const expires = new Date(+now + 900_000);
    if (this.db) await this.db.query(`
      INSERT INTO telegram_ephemeral (key_hash, value_hash, expires_at) VALUES ($1, $2, $3)
      ON CONFLICT (key_hash) DO UPDATE SET value_hash = EXCLUDED.value_hash, expires_at = EXCLUDED.expires_at`,
      [key, digest, expires]);
    else this.entries.set(key, { value: digest, hits: 1, expires: +expires });
  }

  async consume(chat: string, now: Date, digest?: string): Promise<string | null> {
    const key = this.key("consent:" + chat);
    if (this.db) {
      const { rows } = await this.db.query<{ value_hash: string }>(`
        DELETE FROM telegram_ephemeral WHERE key_hash = $1 AND expires_at > $2
          AND ($3::text IS NULL OR value_hash = $3) RETURNING value_hash`, [key, now, digest ?? null]);
      return rows[0]?.value_hash ?? null;
    }
    const old = this.entries.get(key);
    if (!old || old.expires <= +now || (digest && old.value !== digest)) return null;
    this.entries.delete(key);
    return old.value;
  }

  async forget(chat: string) {
    const keys = ["consent:", "limit:all:", "limit:parser:", "limit:report:"].map(prefix => this.key(prefix + chat));
    if (this.db) await this.db.query("DELETE FROM telegram_ephemeral WHERE key_hash = ANY($1::text[])", [keys]);
    else for (const key of keys) this.entries.delete(key);
  }
}
