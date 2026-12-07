import { describe, expect, it } from "vitest";
import { MemoryMonitoringRepository } from "@/core/db/memoryRepo";
import { MemorySharedSearchCache } from "@/core/db/searchCache";
import { handleAdminDiagnostics } from "./handler";

describe("GET /api/v2/admin/diagnostics (Sprint B4)", () => {
  const baseEnv: Record<string, string | undefined> = {
    NODE_ENV: "production",
    ADMIN_USER: "ops",
    ADMIN_PASSWORD: "super-secret-admin-password",
    TELEGRAM_BOT_TOKEN: "123456:SUPER_SECRET_BOT_TOKEN",
    DATABASE_URL: "postgres://user:secret_db_pass@neon.tech/db",
  };

  it("returns 404 in production when ADMIN_PASSWORD is not configured", async () => {
    const req = new Request("https://travel-vision.vercel.app/api/v2/admin/diagnostics");
    const res = await handleAdminDiagnostics(req, { env: { NODE_ENV: "production" } });
    expect(res.status).toBe(404);
  });

  it("returns 401 when Basic Auth credentials are missing or invalid", async () => {
    const reqMissing = new Request("https://travel-vision.vercel.app/api/v2/admin/diagnostics");
    const resMissing = await handleAdminDiagnostics(reqMissing, { env: baseEnv });
    expect(resMissing.status).toBe(401);
    expect(resMissing.headers.get("WWW-Authenticate")).toContain("Basic");

    const badAuth = Buffer.from("ops:wrong-password").toString("base64");
    const reqBad = new Request("https://travel-vision.vercel.app/api/v2/admin/diagnostics", {
      headers: { Authorization: `Basic ${badAuth}` },
    });
    const resBad = await handleAdminDiagnostics(reqBad, { env: baseEnv });
    expect(resBad.status).toBe(401);
  });

  it("returns structured diagnostics without leaking any secrets or PII when authorized", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const repo = new MemoryMonitoringRepository();
    const cache = new MemorySharedSearchCache();
    await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], now);
    await cache.set(
      {
        cacheKey: "voos:GRU-LIS:2027-01-15::economy",
        namespace: "voos",
        originIata: "GRU",
        destinationIata: "LIS",
        payload: { ok: true },
        sourceId: "travelpayouts",
        ttlSeconds: 3600,
      },
      now,
    );
    await cache.get("voos:GRU-LIS:2027-01-15::economy", now);

    const okAuth = Buffer.from("ops:super-secret-admin-password").toString("base64");
    const req = new Request("https://travel-vision.vercel.app/api/v2/admin/diagnostics", {
      headers: { Authorization: `Basic ${okAuth}` },
    });
    const res = await handleAdminDiagnostics(req, {
      env: baseEnv,
      repo,
      sharedCache: cache,
      now,
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const raw = await res.text();
    expect(raw).not.toContain("super-secret-admin-password");
    expect(raw).not.toContain("SUPER_SECRET_BOT_TOKEN");
    expect(raw).not.toContain("secret_db_pass");

    const body = JSON.parse(raw) as {
      routes: { totalActive: number };
      sharedCache: { activeEntries: number; totalHits: number };
      telegram: { configured: boolean };
    };
    expect(body.routes.totalActive).toBe(1);
    expect(body.sharedCache).toEqual({ activeEntries: 1, totalHits: 1 });
    expect(body.telegram.configured).toBe(true);
  });

  it("keeps alert counts as null (never false 0) when row_security_active is true on the pool", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const repo = new MemoryMonitoringRepository();
    const cache = new MemorySharedSearchCache();
    const rlsPool = {
      async query(sql: string) {
        if (sql.includes("row_security_active")) return { rows: [{ rls: true }] };
        if (sql.includes("monitoring_provider_budget")) return { rows: [] };
        if (sql.includes("sent_notifications")) return { rows: [{ sent_24h: 0, failed_24h: 0, queued: 0 }] };
        return { rows: [{ count: 0 }] };
      },
    };

    const okAuth = Buffer.from("ops:super-secret-admin-password").toString("base64");
    const req = new Request("https://travel-vision.vercel.app/api/v2/admin/diagnostics", {
      headers: { Authorization: `Basic ${okAuth}` },
    });
    const res = await handleAdminDiagnostics(req, {
      env: baseEnv,
      repo,
      sharedCache: cache,
      pool: rlsPool as never,
      now,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      alerts: {
        linkedUsersCount: number | null;
        activeRulesCount: number | null;
        sentLast24h: number | null;
        failedLast24h: number | null;
        queuedPending: number | null;
      };
    };
    expect(body.alerts).toEqual({
      linkedUsersCount: null,
      activeRulesCount: null,
      sentLast24h: null,
      failedLast24h: null,
      queuedPending: null,
    });
  });
});
