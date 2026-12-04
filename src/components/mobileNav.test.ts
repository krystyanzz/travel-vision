import { describe, expect, it } from "vitest";
import { activeMobileTab } from "./mobileNav";

describe("activeMobileTab", () => {
  it("mapeia rotas principais para suas respectivas abas", () => {
    expect(activeMobileTab("/")).toBe("home");
    expect(activeMobileTab("/busca")).toBe("busca");
    expect(activeMobileTab("/explorar")).toBe("explorar");
    expect(activeMobileTab("/ferias")).toBe("ferias");
  });

  it("agrupa rotas secundárias na aba Mais", () => {
    expect(activeMobileTab("/simulador")).toBe("mais");
    expect(activeMobileTab("/carteira")).toBe("mais");
    expect(activeMobileTab("/radar")).toBe("mais");
    expect(activeMobileTab("/privacidade")).toBe("mais");
  });
});
