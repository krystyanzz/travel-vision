import type { Pool } from "pg";

export class WorkerDatabaseConfigurationError extends Error {}

export function requireWorkerUrl(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV === "production" && env.DATABASE_URL && !env.DATABASE_WORKER_URL?.trim())
    throw new WorkerDatabaseConfigurationError("DATABASE_WORKER_URL é obrigatória em produção com PostgreSQL.");
  return env.DATABASE_WORKER_URL?.trim() || env.DATABASE_URL;
}

const roleChecks = new WeakMap<Pool, Promise<void>>();

export function verifyWorkerRole(pool: Pool) {
  const existing = roleChecks.get(pool);
  if (existing) return existing;
  const check = (async () => {
    const { rows: [role] } = await pool.query<{ rolbypassrls: boolean }>(
      "SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user");
    if (!role?.rolbypassrls) throw new WorkerDatabaseConfigurationError(
      "A conta PostgreSQL de DATABASE_WORKER_URL precisa do atributo BYPASSRLS.");
  })().catch(error => {
    roleChecks.delete(pool);
    throw error;
  });
  roleChecks.set(pool, check);
  return check;
}
