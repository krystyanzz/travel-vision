import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runtimeCacheDir } from "./runtimePaths";
import { serpCacheDir } from "./robots/robots/serpapiGoogle";

describe("runtimeCacheDir", () => {
  const originalVercel = process.env.VERCEL;

  afterEach(() => {
    if (originalVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
  });

  it("usa .cache no diretório do projeto fora da Vercel", () => {
    const dir = runtimeCacheDir("serpapi", {});
    expect(dir).toBe(path.join(process.cwd(), ".cache", "serpapi"));
  });

  it("usa os.tmpdir() na Vercel para não falhar em /var/task somente leitura", () => {
    const dir = runtimeCacheDir("serpapi", { VERCEL: "1" });
    expect(dir).toBe(path.join(os.tmpdir(), "travel-vision-cache", "serpapi"));
  });

  it("serpCacheDir respeita VERCEL=1", () => {
    process.env.VERCEL = "1";
    expect(serpCacheDir()).toBe(path.join(os.tmpdir(), "travel-vision-cache", "serpapi"));
  });
});
