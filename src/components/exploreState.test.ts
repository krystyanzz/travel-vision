import { describe, expect, it } from "vitest";
import { exploreQuerySchema } from "@/core/contracts/api";
import { airport, METRO_AREAS } from "@/core/airportsDb";
import { buildExploreSearchParams, type ExploreFilters } from "@/lib/exploreApi";
import {
  autoOriginRejected,
  cursorForFilters,
  defaultMonitorOrigin,
  metroOriginsFrom,
  ORIGIN_DISMISSED_KEY,
  originHint,
  readOriginDismissed,
  rememberOriginDismissed,
  routeMapDefaultOrigin,
  routeMapRecoveryOrigin,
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

const metros = metroOriginsFrom(METRO_AREAS);
const monitorOrigin = (remembered: string | null, urlOrigins: string | null = null, dismissed = false) =>
  defaultMonitorOrigin({ urlOrigins, remembered, metros, dismissed });

describe("origem padrão do monitor", () => {
  it("sem origins na URL, aplica só a última origem buscada", () => {
    expect(monitorOrigin("VIX")).toEqual({ airport: "VIX", city: null });
  });

  it("a URL manda: com origins na URL a origem lembrada não entra nem se mistura", () => {
    expect(monitorOrigin("VIX", "GRU,GIG")).toBeNull();
    expect(monitorOrigin("VIX", "")).toBeNull();
  });

  it("sem origem lembrada válida não aplica nada (todas as origens)", () => {
    expect(monitorOrigin(null)).toBeNull();
    expect(monitorOrigin("Vitória")).toBeNull();
    expect(monitorOrigin("GRU,GIG")).toBeNull();
  });

  it("normaliza um código salvo em minúsculas", () => {
    expect(monitorOrigin(" vix ")?.airport).toBe("VIX");
  });

  it("código de cidade (SAO, RIO, BHZ) vira o aeroporto principal, uma origem só", () => {
    expect(monitorOrigin("SAO")).toEqual({ airport: "GRU", city: "São Paulo" });
    expect(monitorOrigin("RIO")).toEqual({ airport: "GIG", city: "Rio de Janeiro" });
    expect(monitorOrigin("bhz")).toEqual({ airport: "CNF", city: "Belo Horizonte" });
  });

  it("toda cidade lembrada vira uma origem que a consulta de ofertas aceita", () => {
    // regressão: origins=SAO era recusado (400) e o cliente via "Confira os filtros informados"
    expect(exploreQuerySchema.parse({ origins: "SAO" }).origins).toEqual(["GRU", "CGH", "VCP"]);
    for (const code of Object.keys(METRO_AREAS)) {
      const origin = monitorOrigin(code);
      expect(origin, code).not.toBeNull();
      expect(exploreQuerySchema.safeParse({ origins: origin?.airport }).success, code).toBe(true);
    }
  });

  it("quem tirou a origem automática nesta sessão não a recebe de volta ao recarregar", () => {
    expect(monitorOrigin("VIX", null, true)).toBeNull();
    expect(monitorOrigin("SAO", null, true)).toBeNull();
  });

  it("a dica diz de onde veio a origem", () => {
    expect(originHint({ airport: "VIX", city: null })).toBe("Origem da sua última busca");
    expect(originHint({ airport: "GRU", city: "São Paulo" })).toBe("Aeroporto principal de São Paulo, cidade da sua última busca");
  });
});

describe("origem automática recusada pela consulta", () => {
  it("se a consulta recusar a origem aplicada sozinha, ela sai", () => {
    expect(autoOriginRejected({ errorCode: "VALIDATION_ERROR", origins: ["XYZ"], autoOrigin: "XYZ" })).toBe(true);
  });

  it("não mexe em origens escolhidas pelo cliente nem em outros erros", () => {
    expect(autoOriginRejected({ errorCode: "VALIDATION_ERROR", origins: ["XYZ", "GRU"], autoOrigin: "XYZ" })).toBe(false);
    expect(autoOriginRejected({ errorCode: "VALIDATION_ERROR", origins: ["XYZ"], autoOrigin: null })).toBe(false);
    expect(autoOriginRejected({ errorCode: "PROVIDER_ERROR", origins: ["XYZ"], autoOrigin: "XYZ" })).toBe(false);
    expect(autoOriginRejected({ errorCode: null, origins: ["XYZ"], autoOrigin: "XYZ" })).toBe(false);
  });
});

describe("origem retirada nesta sessão", () => {
  it("grava e lê a marca na sessão do navegador", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readOriginDismissed(() => storage)).toBe(false);
    rememberOriginDismissed(() => storage);
    expect(data.get(ORIGIN_DISMISSED_KEY)).toBe("1");
    expect(readOriginDismissed(() => storage)).toBe(true);
  });

  it("armazenamento bloqueado não quebra a página", () => {
    const blocked = () => {
      throw new Error("SecurityError");
    };
    expect(readOriginDismissed(blocked)).toBe(false);
    expect(() => rememberOriginDismissed(blocked)).not.toThrow();
  });
});

describe("origem inicial da malha aérea", () => {
  it("sem origem lembrada, abre em Vitória", () => {
    expect(routeMapDefaultOrigin(null, metros, "VIX")).toBe("VIX");
    expect(routeMapDefaultOrigin("<script>", metros, "VIX")).toBe("VIX");
  });

  it("aeroporto lembrado abre direto nele", () => {
    expect(routeMapDefaultOrigin("CNF", metros, "VIX")).toBe("CNF");
  });

  it("cidade lembrada abre no aeroporto principal, que a malha conhece", () => {
    expect(routeMapDefaultOrigin("SAO", metros, "VIX")).toBe("GRU");
    expect(routeMapDefaultOrigin("RIO", metros, "VIX")).toBe("GIG");
    expect(routeMapDefaultOrigin("BHZ", metros, "VIX")).toBe("CNF");
    for (const code of Object.keys(METRO_AREAS)) {
      expect(airport(routeMapDefaultOrigin(code, metros, "VIX")), code).toBeDefined();
    }
  });

  it("origem lembrada que a malha não conhece volta para Vitória; escolha do cliente não muda", () => {
    expect(routeMapRecoveryOrigin({ status: 404, origin: "XYZ", fromMemory: true, fallback: "VIX" })).toBe("VIX");
    expect(routeMapRecoveryOrigin({ status: 400, origin: "XYZ", fromMemory: true, fallback: "VIX" })).toBe("VIX");
    expect(routeMapRecoveryOrigin({ status: 404, origin: "XYZ", fromMemory: false, fallback: "VIX" })).toBeNull();
    expect(routeMapRecoveryOrigin({ status: 502, origin: "XYZ", fromMemory: true, fallback: "VIX" })).toBeNull();
    expect(routeMapRecoveryOrigin({ status: 404, origin: "VIX", fromMemory: true, fallback: "VIX" })).toBeNull();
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

  it("devolve o código de cidade como foi salvo (a conversão é da regra de origem)", () => {
    expect(readRememberedOrigin(() => ({ getItem: () => "SAO" }))).toBe("SAO");
    expect(readRememberedOrigin(() => ({ getItem: () => "RIO" }))).toBe("RIO");
    expect(monitorOrigin(readRememberedOrigin(() => ({ getItem: () => "SAO" })))?.airport).toBe("GRU");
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

  it("malha indisponível neste ambiente não oferece um repetir que nunca funcionaria", () => {
    const off = routeMapErrorMessage(503);
    expect(off.canRetry).toBe(false);
    expect(off.message).not.toMatch(/cota|fornecedor|servidor|chave|AirLabs/i);
  });

  it("falha do fornecedor ou da rede vira mensagem clara com nova tentativa", () => {
    for (const status of [0, 500, 502]) {
      const { message, canRetry } = routeMapErrorMessage(status);
      expect(canRetry).toBe(true);
      expect(message).not.toMatch(/cota|fornecedor|servidor|chave|AirLabs/i);
    }
  });
});
