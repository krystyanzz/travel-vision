import { describe, expect, it } from "vitest";
import { buildExploreSearchParams, type ExploreFilters } from "@/lib/exploreApi";
import {
  cursorForFilters,
  defaultMonitorOrigin,
  exploreFiltersKey,
  filtersForUrl,
  hashOpensSection,
  nextPageFrom,
  readRememberedOrigin,
  REMEMBERED_ORIGIN_KEY,
  routeMapErrorMessage,
  routeMapOriginParam,
} from "./exploreState";
import { exploreUrl } from "./exploreUrl";

const base: ExploreFilters = {
  origins: [],
  destinations: [],
  cabin: "",
  mode: "both",
  programs: [],
  minDealScore: null,
  verdict: "",
  directOnly: false,
  userCpmCostBrl: null,
  minSeats: null,
  maxMiles: null,
  limit: 100,
  simulateError: false,
};

describe("origem padrão do monitor", () => {
  it("sem origins na URL, aplica só a última origem buscada", () => {
    expect(defaultMonitorOrigin({ urlOrigins: null, remembered: "VIX" })).toBe("VIX");
  });

  it("a URL manda: com origins na URL a origem lembrada não entra nem se mistura", () => {
    expect(defaultMonitorOrigin({ urlOrigins: "GRU,GIG", remembered: "VIX" })).toBeNull();
    expect(defaultMonitorOrigin({ urlOrigins: "", remembered: "VIX" })).toBeNull();
  });

  it("sem origem lembrada válida não aplica nada (todas as origens)", () => {
    expect(defaultMonitorOrigin({ urlOrigins: null, remembered: null })).toBeNull();
    expect(defaultMonitorOrigin({ urlOrigins: null, remembered: "Vitória" })).toBeNull();
    expect(defaultMonitorOrigin({ urlOrigins: null, remembered: "GRU,GIG" })).toBeNull();
  });

  it("normaliza um código salvo em minúsculas", () => {
    expect(defaultMonitorOrigin({ urlOrigins: null, remembered: " vix " })).toBe("VIX");
  });
});

describe("leitura da origem lembrada no navegador", () => {
  it("lê a mesma chave que a busca grava", () => {
    const storage = { getItem: (key: string) => (key === "tv:origem" ? "CNF" : null) };
    expect(REMEMBERED_ORIGIN_KEY).toBe("tv:origem");
    expect(readRememberedOrigin(() => storage)).toBe("CNF");
  });

  it("modo privado ou armazenamento bloqueado não quebra a página", () => {
    expect(
      readRememberedOrigin(() => {
        throw new Error("SecurityError");
      }),
    ).toBeNull();
    expect(
      readRememberedOrigin(() => ({
        getItem: () => {
          throw new Error("blocked");
        },
      })),
    ).toBeNull();
  });

  it("ignora valor vazio ou adulterado", () => {
    expect(readRememberedOrigin(() => ({ getItem: () => null }))).toBeNull();
    expect(readRememberedOrigin(() => ({ getItem: () => "<script>" }))).toBeNull();
  });
});

describe("origem automática fora da URL compartilhável", () => {
  it("a origem aplicada sozinha pelo navegador não vai para a URL", () => {
    expect(filtersForUrl({ ...base, origins: ["VIX"] }, "VIX").origins).toEqual([]);
  });

  it("origens escolhidas pelo cliente vão para a URL", () => {
    expect(filtersForUrl({ ...base, origins: ["VIX", "GRU"] }, "VIX").origins).toEqual(["VIX", "GRU"]);
    expect(filtersForUrl({ ...base, origins: ["GRU"] }, "VIX").origins).toEqual(["GRU"]);
    expect(filtersForUrl({ ...base, origins: ["VIX"] }, null).origins).toEqual(["VIX"]);
  });

  it("com exploreUrl, mantém de=, #mapa e os demais filtros", () => {
    const filters = filtersForUrl<ExploreFilters>({ ...base, origins: ["VIX"], cabin: "business" }, "VIX");
    const url = exploreUrl({
      search: "?de=VIX",
      hash: "#mapa",
      filters: buildExploreSearchParams({ ...filters, cursor: null, limit: undefined }),
      telegramOpen: false,
    });
    expect(url).toBe("/explorar?de=VIX&cabin=business#mapa");
  });
});

describe("Carregar mais ofertas (cursor)", () => {
  const key = exploreFiltersKey(base);

  it("só existe próxima página quando a resposta traz cursor", () => {
    expect(nextPageFrom({ hasMore: true, nextCursor: "c2" }, key)).toEqual({ filtersKey: key, cursor: "c2" });
    expect(nextPageFrom({ hasMore: false, nextCursor: null }, key)).toBeNull();
    expect(nextPageFrom({ hasMore: true, nextCursor: null }, key)).toBeNull();
    expect(nextPageFrom({ hasMore: false, nextCursor: "c2" }, key)).toBeNull();
    expect(nextPageFrom(null, key)).toBeNull();
  });

  it("mudar filtros descarta o cursor antigo", () => {
    const page = nextPageFrom({ hasMore: true, nextCursor: "c2" }, key);
    expect(cursorForFilters(page, key)).toBe("c2");
    expect(cursorForFilters(page, exploreFiltersKey({ ...base, cabin: "business" }))).toBeNull();
    expect(cursorForFilters(page, exploreFiltersKey({ ...base, origins: ["VIX"] }))).toBeNull();
    expect(cursorForFilters(null, key)).toBeNull();
  });

  it("a página seguinte continua os mesmos filtros (o cursor não entra na chave)", () => {
    expect(exploreFiltersKey({ ...base, cursor: "c2" })).toBe(key);
  });
});

describe("seções sob demanda do Explorar", () => {
  it("#mapa abre a malha e #parceiros o mapa de parceiros", () => {
    expect(hashOpensSection("#mapa", "mapa")).toBe(true);
    expect(hashOpensSection("#parceiros", "parceiros")).toBe(true);
    expect(hashOpensSection("#parceiros", "mapa")).toBe(false);
    expect(hashOpensSection("", "mapa")).toBe(false);
    expect(hashOpensSection("#", "mapa")).toBe(false);
  });

  it("?de= dos hubs e da busca abre a malha já montada só com código válido", () => {
    expect(routeMapOriginParam("GRU")).toBe("GRU");
    expect(routeMapOriginParam("vix")).toBe("VIX");
    expect(routeMapOriginParam("GRU1")).toBeNull();
    expect(routeMapOriginParam("")).toBeNull();
    expect(routeMapOriginParam(null)).toBeNull();
  });
});

describe("mensagens da malha aérea", () => {
  it("aeroporto inválido pede outra escolha, sem botão de repetir", () => {
    expect(routeMapErrorMessage(404)).toEqual({ message: "Não encontramos esse aeroporto. Escolha outro na lista.", canRetry: false });
    expect(routeMapErrorMessage(400).canRetry).toBe(false);
  });

  it("limite do dia respeita o Retry-After e não fala de bastidor", () => {
    const daily = routeMapErrorMessage(429, 36_000);
    expect(daily.canRetry).toBe(false);
    expect(daily.message).toContain("amanhã");
    expect(routeMapErrorMessage(429, 30)).toEqual({ message: "Muitas consultas em pouco tempo. Tente de novo em instantes.", canRetry: true });
  });

  it("falha do fornecedor ou da rede vira mensagem clara com nova tentativa", () => {
    for (const status of [0, 500, 502, 503]) {
      const { message, canRetry } = routeMapErrorMessage(status);
      expect(canRetry).toBe(true);
      expect(message).not.toMatch(/cota|fornecedor|servidor|chave|AirLabs/i);
    }
  });
});
