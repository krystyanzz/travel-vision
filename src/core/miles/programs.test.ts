import { describe, expect, it } from "vitest";
import { PROGRAMS, routesFrom, routesTo, TRANSFER_ROUTES } from "./programs";
import { reachableMiles, type WalletEntry } from "./wallet";

describe("programas e rotas de transferência curadas (CP-01)", () => {
  it("mantém catálogo íntegro com fontes oficiais e datas de revisão", () => {
    const byId = new Map(PROGRAMS.map((p) => [p.id, p]));
    expect(byId.size).toBe(PROGRAMS.length);

    for (const route of TRANSFER_ROUTES) {
      expect(byId.get(route.from)?.kind).toBe("banco");
      expect(byId.get(route.to)?.kind).toBe("aereo");
      expect(route.ratio).toBeGreaterThan(0);
      expect(route.ratio).toBeLessThanOrEqual(1);
      expect(route.ratioLabel).toMatch(/^\d+(,\d+)?:\d+$/);
      expect(route.sourceUrl).toMatch(/^https:\/\//);
      expect(route.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("marca rotas brasileiras padrão 1:1 como verificadas e cobre programas internacionais relevantes", () => {
    const verifiedPairs = new Set(
      TRANSFER_ROUTES.filter((r) => r.verified).map((r) => `${r.from}>${r.to}`),
    );
    for (const bank of ["livelo", "esfera", "c6_atomos", "itau"]) {
      for (const airline of ["smiles", "latam_pass", "azul_fidelidade"]) {
        expect(verifiedPairs.has(`${bank}>${airline}`)).toBe(true);
      }
    }

    expect(routesTo("avios").find((r) => r.from === "esfera")).toMatchObject({
      ratio: 0.5,
      ratioLabel: "2:1",
      verified: true,
    });
    expect(routesTo("avios").find((r) => r.from === "livelo")).toMatchObject({
      ratioLabel: "3,5:1",
      verified: true,
    });
    expect(routesTo("flyingblue").find((r) => r.from === "livelo")).toMatchObject({
      ratioLabel: "3,5:1",
      verified: true,
    });
    expect(routesTo("tap").find((r) => r.from === "c6_atomos")).toMatchObject({
      ratio: 1,
      ratioLabel: "1:1",
      verified: true,
    });
    expect(routesTo("tap").find((r) => r.from === "esfera")).toMatchObject({
      ratioLabel: "2,7:1",
      verified: true,
    });
  });

  it("não lista a parceria encerrada Livelo → TAP Miles&Go", () => {
    expect(routesFrom("livelo").some((r) => r.to === "tap")).toBe(false);
  });

  it("aplica paridades fracionárias reais no cálculo de milhas alcançáveis", () => {
    const wallet: WalletEntry[] = [
      { programId: "esfera", balance: 30_000 },
      { programId: "livelo", balance: 35_000 },
    ];
    const avios = reachableMiles(wallet, "avios");
    // 30.000 Esfera (2:1) = 15.000 Avios; 35.000 Livelo (3,5:1) = 10.000 Avios
    expect(avios.total).toBe(25_000);
    expect(avios.viaTransfer).toEqual([
      { fromProgramId: "livelo", pointsNeeded: 35_000, milesObtained: 10_000, bonusPercent: 0 },
      { fromProgramId: "esfera", pointsNeeded: 30_000, milesObtained: 15_000, bonusPercent: 0 },
    ]);
  });
});
