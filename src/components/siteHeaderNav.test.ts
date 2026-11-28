import { describe, expect, it } from "vitest";
import { isCurrentNavLink, needsFullNavigation } from "./siteHeaderNav";

describe("needsFullNavigation", () => {
  it("forces a full page load for a query link to the page already open", () => {
    // o Explorar lê ?telegram=1 só ao montar: navegação client-side na mesma página não abriria o painel
    expect(needsFullNavigation("/explorar?telegram=1", "/explorar")).toBe(true);
  });

  it("keeps client-side navigation everywhere else", () => {
    expect(needsFullNavigation("/explorar?telegram=1", "/")).toBe(false);
    expect(needsFullNavigation("/explorar?telegram=1", "/carteira")).toBe(false);
    expect(needsFullNavigation("/explorar", "/explorar")).toBe(false);
    expect(needsFullNavigation("/carteira", "/explorar")).toBe(false);
  });
});

describe("isCurrentNavLink", () => {
  const all = ["/busca", "/explorar", "/explorar?telegram=1", "/carteira", "/simulador", "/ferias"];

  it("marks plain section links as current when no sibling query link matches", () => {
    expect(isCurrentNavLink("/explorar", "/explorar", "", all)).toBe(true);
    expect(isCurrentNavLink("/carteira", "/carteira/historico", "", all)).toBe(true);
    expect(isCurrentNavLink("/explorar?telegram=1", "/explorar", "", all)).toBe(false);
    expect(isCurrentNavLink("/busca", "/explorar", "", all)).toBe(false);
  });

  it("highlights Alertas (/explorar?telegram=1) instead of Explorar when ?telegram=1 is active", () => {
    expect(isCurrentNavLink("/explorar?telegram=1", "/explorar", "?telegram=1", all)).toBe(true);
    expect(isCurrentNavLink("/explorar?telegram=1", "/explorar", "origins=GRU&telegram=1", all)).toBe(true);
    expect(isCurrentNavLink("/explorar", "/explorar", "?telegram=1", all)).toBe(false);
    expect(isCurrentNavLink("/explorar", "/explorar", "origins=GRU", all)).toBe(true);
  });
});
