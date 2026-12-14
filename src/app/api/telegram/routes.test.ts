import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as issue } from "./link/route";
import { POST as receive } from "./webhook/route";
import { DELETE as unlink } from "./unlink/route";
import { tokenHash } from "../../../../services/telegram-bot/src/store";

const fakes = vi.hoisted(() => ({
  issue: vi.fn(async (_owner: string, _hash: string, _expires: Date) => {}),
  unlink: vi.fn(async (_owner: string) => true),
  handle: vi.fn(async (_update: unknown) => {}),
}));
vi.mock("../../../../services/telegram-bot/src/runtime", () => ({ telegramRuntime: async () => ({
  handle: fakes.handle, store: { issue: fakes.issue, unlink: fakes.unlink },
}) }));
vi.mock("../../../core/db/runtime", () => ({
  monitoringRuntime: async () => ({ repo: {}, wake: () => {} }),
  MonitoringUnavailable: class extends Error {},
}));

describe("Rotas do Telegram", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("protege emissão e exclusão com identidade assinada e persiste apenas o hash", async () => {
    vi.stubEnv("PROVIDER_MODE", "live");
    vi.stubEnv("MONITORING_OWNER_HEADER_SECRET", "owner-test");
    vi.stubEnv("TELEGRAM_MODE", "webhook");
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "bot-test");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "TravelVisionAlertBot");
    const owner = "01234567-1234-4321-8123-123456789abc";
    const signature = createHmac("sha256", "owner-test").update(owner).digest("hex");
    const request = (method: "POST" | "DELETE", signed: boolean) => new Request("http://localhost/api/telegram/link", {
      method, headers: { "x-owner-id": owner, "x-owner-signature": signed ? signature : "invalid" },
    });

    expect((await issue(request("POST", false))).status).toBe(401);
    expect((await unlink(request("DELETE", false))).status).toBe(401);
    const response = await issue(request("POST", true));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const result = await response.json();
    expect(result).toMatchObject({ botUsername: "TravelVisionAlertBot", mode: "webhook" });
    const token = new URL(result.deepLinkUrl).searchParams.get("start");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fakes.issue).toHaveBeenCalledWith(owner, tokenHash(token!), new Date(result.expiresAt));
    const unlinked = await unlink(request("DELETE", true));
    expect(await unlinked.json()).toEqual({ unlinked: true });
    expect(unlinked.headers.get("set-cookie")).toContain("tv_owner_session=; Path=/; Max-Age=0");
    expect(fakes.unlink).toHaveBeenCalledExactlyOnceWith(owner);
  });

  it("despacha somente updates autenticados no modo webhook", async () => {
    vi.stubEnv("TELEGRAM_MODE", "webhook");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "secret-test");
    const request = (secret: string) => new Request("http://localhost/api/telegram/webhook", {
      method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret }, body: '{"update_id":42}',
    });
    expect((await receive(request("wrong-test"))).status).toBe(401);
    expect((await receive(request("secret-test"))).status).toBe(200);
    expect(fakes.handle).toHaveBeenCalledExactlyOnceWith({ update_id: 42 });
  });
});

it("shares the owner between browser alert and pairing calls and rejects replay of expired credentials", async () => {
  const { NextRequest } = await import("next/server");
  const { middleware } = await import("../../../middleware");
  const { forOwner } = await import("../alerts/handler");
  const { POST: session } = await import("../session/route");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PROVIDER_MODE", "live");
  vi.stubEnv("DATABASE_URL", "postgres://test");
  vi.stubEnv("APP_BASE_URL", "https://travel.test");
  vi.stubEnv("SESSION_SECRET", "session-test");
  vi.stubEnv("MONITORING_OWNER_HEADER_SECRET", "owner-test");
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "bot-test");
  vi.stubEnv("TELEGRAM_BOT_USERNAME", "TravelVisionAlertBot");
  try {
    const request = (path: string, headers: Record<string, string>, method = "POST") =>
      new Request("https://travel.test/api/" + path, { method, headers: { origin: "https://travel.test", ...headers } });
    // Sessão anônima emitida sob demanda em POST /api/session (libera bfcache em GET /explorar)
    expect(middleware(new NextRequest("https://travel.test/explorar")).headers.get("set-cookie")).toBeNull();
    const setCookie = session(request("session", {})).headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^tv_owner_session=/);
    expect(setCookie).toContain("HttpOnly; SameSite=Lax");
    expect(setCookie).toContain("Secure");
    const cookie = setCookie.split(";")[0];
    const owner = cookie.split("=")[1].split(".")[0];
    const action = vi.fn(async (_repo, _ownerId: string) => Response.json({ ok: true }));
    const [alerts, link] = await Promise.all([forOwner(request("alerts", { cookie }), action), issue(request("telegram/link", { cookie }))]);
    expect([alerts.status, link.status]).toEqual([200, 200]);
    expect(action.mock.lastCall?.[1]).toBe(owner);
    expect(fakes.issue.mock.lastCall?.[0]).toBe(owner);
    expect((await unlink(request("telegram/unlink", { cookie, origin: "https://other.test" }, "DELETE"))).status).toBe(401);

    const sign = (secret: string, value: string) => createHmac("sha256", secret).update(value).digest("hex");
    const expired = Math.floor(Date.now() / 1000) - 600;
    const expiredPayload = owner + "." + expired;
    const expiredCookie = "tv_owner_session=" + expiredPayload + "." + sign("session-test", expiredPayload);
    expect((await unlink(request("telegram/unlink", { cookie: expiredCookie }, "DELETE"))).status).toBe(401);
    expect((await unlink(request("telegram/unlink", { cookie: cookie + "deadbeef" }, "DELETE"))).status).toBe(401);
    const signed = (timestamp: number) => ({ "x-owner-id": owner, "x-owner-timestamp": String(timestamp),
      "x-owner-signature": sign("owner-test", owner + "." + timestamp) });
    expect((await issue(request("telegram/link", signed(expired)))).status).toBe(401);
    expect((await issue(request("telegram/link", signed(Math.floor(Date.now() / 1000))))).status).toBe(200);
    expect(session(request("session", {})).headers.get("set-cookie")).toMatch(/^tv_owner_session=/);
  } finally { vi.unstubAllEnvs(); vi.clearAllMocks(); }
});
