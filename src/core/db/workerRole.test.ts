import { afterEach, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { createPostgresRepository } from "./postgresRepo";
import { PostgresBotStore } from "../../../services/telegram-bot/src/postgres-store";

afterEach(() => vi.restoreAllMocks());

it("requires a worker connection in production when PostgreSQL is configured", () => {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", DATABASE_URL: "postgres://api" };
  expect(() => createPostgresRepository(env)).toThrow("DATABASE_WORKER_URL");
  expect(() => new PostgresBotStore(env)).toThrow("DATABASE_WORKER_URL");
});

it("refuses to initialize worker and bot lookup pools without BYPASSRLS", async () => {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", DATABASE_URL: "postgres://api", DATABASE_WORKER_URL: "postgres://worker" };
  const query = vi.spyOn(Pool.prototype, "query")
    .mockImplementation(async () => ({ rows: [{ rolbypassrls: false }] }));
  const repo = createPostgresRepository(env);
  const store = new PostgresBotStore(env);
  try {
    await expect(repo.verifyWorkerRole()).rejects.toThrow("BYPASSRLS");
    await expect(store.verifyWorkerRole()).rejects.toThrow("BYPASSRLS");
    expect(query).toHaveBeenCalledWith("SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user");
  } finally {
    await Promise.all([repo.close(), store.close()]);
  }
});
