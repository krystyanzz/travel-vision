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
    expect(await (await unlink(request("DELETE", true))).json()).toEqual({ unlinked: true });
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
