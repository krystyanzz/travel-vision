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
  it("marks plain section links as current, never query links", () => {
    expect(isCurrentNavLink("/explorar", "/explorar")).toBe(true);
    expect(isCurrentNavLink("/carteira", "/carteira/historico")).toBe(true);
    expect(isCurrentNavLink("/explorar?telegram=1", "/explorar")).toBe(false);
    expect(isCurrentNavLink("/busca", "/explorar")).toBe(false);
  });
});
