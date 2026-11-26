import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvConfig } from "@next/env";
import { Pool } from "pg";

export interface Migration { name: string; sql: string }

export async function runMigrations(pool: Pool, migrations: Migration[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('travel-vision:migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS monitoring_schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    for (const migration of [...migrations].sort((a, b) => a.name.localeCompare(b.name))) {
      const checksum = createHash("sha256").update(migration.sql.replace(/\r\n/g, "\n")).digest("hex");
      const { rows: [previous] } = await client.query<{ checksum: string }>(
        "SELECT checksum FROM monitoring_schema_migrations WHERE name = $1", [migration.name]);
      if (previous) {
        if (previous.checksum !== checksum) throw new Error("Migration alterada: " + migration.name);
        continue;
      }
      await client.query(migration.sql);
      await client.query("INSERT INTO monitoring_schema_migrations (name, checksum) VALUES ($1, $2)", [migration.name, checksum]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  loadEnvConfig(process.cwd());
  const url = process.env.DATABASE_DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("Banco de dados não configurado.");
  const directory = fileURLToPath(new URL("../db/migrations", import.meta.url));
  const names = (await readdir(directory)).filter(name => /^\d{4}_.+\.sql$/.test(name));
  const migrations = await Promise.all(names.map(async name => ({ name, sql: await readFile(join(directory, name), "utf8") })));
  const pool = new Pool({ connectionString: url, max: 1 });
  try { await runMigrations(pool, migrations); }
  finally { await pool.end(); }
  console.log("Migrações PostgreSQL verificadas.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error("Falha ao aplicar a migração PostgreSQL. Verifique a conexão, as permissões e as versões das migrações.");
    process.exitCode = 1;
  });
}
