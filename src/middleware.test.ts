import { afterEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

afterEach(() => vi.unstubAllEnvs());

it("challenges malformed Basic credentials and accepts passwords containing colons", () => {
  vi.stubEnv("ADMIN_USER", "admin");
  vi.stubEnv("ADMIN_PASSWORD", "segredo:com:dois:pontos");
  const request = (authorization: string) =>
    new NextRequest("https://travel.test/admin", { headers: { authorization } });
  expect(middleware(request("Basic !!!")).status).toBe(401);
  expect(middleware(request("Basic " + btoa("admin:segredo"))).status).toBe(401);
  expect(middleware(request("Basic " + btoa("wrong:segredo:com:dois:pontos"))).status).toBe(401);
  expect(middleware(request("Basic " + btoa("admin:segredo:com:dois:pontos"))).status).toBe(200);
});
