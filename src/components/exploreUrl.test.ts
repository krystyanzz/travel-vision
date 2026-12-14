import { describe, expect, it } from "vitest";
import { exploreUrl } from "./exploreUrl";

const parse = (url: string) => {
  const u = new URL(url, "http://x");
  return { path: u.pathname, params: Object.fromEntries(u.searchParams), hash: u.hash };
};

describe("URL do Explorar ao aplicar filtros", () => {
  it("atualiza e remove o período sem conservar datas antigas", () => {
    const base = { search: "?departFrom=2027-01-01&departTo=2027-01-31", hash: "", telegramOpen: false };
    const filters = new URLSearchParams("departFrom=2027-10-01&departTo=2027-10-31");
    expect(parse(exploreUrl({ ...base, filters })).params).toEqual(Object.fromEntries(filters));
    expect(parse(exploreUrl({ ...base, filters: new URLSearchParams() })).params).toEqual({});
  });

  it("preserva a origem da malha (de) e a âncora #mapa vindas da busca ou dos hubs", () => {
    const url = exploreUrl({ search: "?de=VIX", hash: "#mapa", filters: new URLSearchParams("cabin=business"), telegramOpen: false });
    expect(parse(url)).toEqual({ path: "/explorar", params: { de: "VIX", cabin: "business" }, hash: "#mapa" });
  });

  it("mantém o painel do Telegram reproduzível enquanto ele está aberto", () => {
    const url = exploreUrl({ search: "?telegram=1", hash: "", filters: new URLSearchParams("cabin=business"), telegramOpen: true });
    expect(parse(url).params).toEqual({ telegram: "1", cabin: "business" });
  });

  it("fechar o painel remove só a chave do painel", () => {
    const url = exploreUrl({ search: "?telegram=1&cabin=business&de=GRU", hash: "", filters: new URLSearchParams("cabin=business"), telegramOpen: false });
    expect(parse(url).params).toEqual({ cabin: "business", de: "GRU" });
  });

  it("filtros antigos do monitor saem quando o cliente muda os filtros", () => {
    const url = exploreUrl({ search: "?cabin=business&origins=GRU&cursor=abc", hash: "", filters: new URLSearchParams("mode=cash"), telegramOpen: false });
    expect(parse(url).params).toEqual({ mode: "cash" });
  });

  it("sem nada para guardar, volta para /explorar limpo", () => {
    expect(exploreUrl({ search: "", hash: "", filters: new URLSearchParams(), telegramOpen: false })).toBe("/explorar");
  });
});
