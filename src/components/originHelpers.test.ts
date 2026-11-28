import { describe, expect, it } from "vitest";
import { parse, type Parsed } from "@/core/assistant/parse";
import {
  ORIGIN_STORAGE_KEY,
  findNearestAirport,
  locateStatusText,
  normalizeOriginCode,
  originControlText,
  readRememberedOrigin,
  reaskOriginText,
  shouldReaskForOrigin,
  writeRememberedOrigin,
  type LocateOutcome,
} from "./originHelpers";

// Data de referência dos exemplos: 2026-11-27 (nada aqui lê o relógio real).

/** Armazenamento em memória com a mesma interface do localStorage. */
function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

/** Navegador que bloqueia o armazenamento (aba anônima, cota cheia, cookies bloqueados). */
const blockedStore = {
  getItem: (): string | null => {
    throw new Error("SecurityError");
  },
  setItem: (): void => {
    throw new Error("QuotaExceededError");
  },
};

describe("origem lembrada (localStorage tv:origem)", () => {
  it("lê o código que o cliente escolheu antes", () => {
    expect(ORIGIN_STORAGE_KEY).toBe("tv:origem");
    expect(readRememberedOrigin(memoryStore({ "tv:origem": "VIX" }))).toBe("VIX");
  });

  it("sem nada salvo ou sem armazenamento, não inventa origem", () => {
    expect(readRememberedOrigin(memoryStore())).toBeNull();
    expect(readRememberedOrigin(null)).toBeNull();
    expect(readRememberedOrigin(undefined)).toBeNull();
  });

  it("ignora valor que não é código de aeroporto", () => {
    for (const junk of ["São Paulo", "GR", "GRUU", "G1U", "<img src=x>", ""]) {
      expect(readRememberedOrigin(memoryStore({ "tv:origem": junk }))).toBeNull();
    }
  });

  it("normaliza espaços e minúsculas", () => {
    expect(normalizeOriginCode(" gru ")).toBe("GRU");
    expect(normalizeOriginCode(42)).toBeNull();
    expect(readRememberedOrigin(memoryStore({ "tv:origem": "cnf" }))).toBe("CNF");
  });

  it("grava só código IATA válido, em maiúsculas", () => {
    const store = memoryStore();
    expect(writeRememberedOrigin(store, "rec")).toBe(true);
    expect(store.data.get("tv:origem")).toBe("REC");
    for (const bad of ["", "GR", "GRUU", "G1U", "São"]) expect(writeRememberedOrigin(store, bad)).toBe(false);
    expect(store.data.get("tv:origem")).toBe("REC");
  });

  it("o que foi gravado volta igual na próxima visita", () => {
    const store = memoryStore();
    writeRememberedOrigin(store, "POA");
    expect(readRememberedOrigin(store)).toBe("POA");
  });

  it("armazenamento bloqueado não quebra a página", () => {
    expect(readRememberedOrigin(blockedStore)).toBeNull();
    expect(writeRememberedOrigin(blockedStore, "GRU")).toBe(false);
    expect(writeRememberedOrigin(null, "GRU")).toBe(false);
  });
});

describe("texto do controle de origem", () => {
  it("com origem: 'Saindo de' e a localização vira só um atalho de ícone", () => {
    expect(originControlText({ code: "GRU", canLocate: true })).toEqual({
      label: "Saindo de",
      placeholder: "Cidade ou aeroporto",
      locate: "icon",
      locateLabel: "Usar minha localização",
    });
  });

  it("sem origem: pede para escolher e oferece 'Usar minha localização' por extenso", () => {
    expect(originControlText({ code: null, canLocate: true })).toEqual({
      label: "Saindo de",
      placeholder: "Escolha de onde você sai",
      locate: "full",
      locateLabel: "Usar minha localização",
    });
  });

  it("código inválido conta como sem origem", () => {
    expect(originControlText({ code: "xx", canLocate: true }).placeholder).toBe("Escolha de onde você sai");
  });

  it("navegador sem localização: não mostra botão que não funciona", () => {
    expect(originControlText({ code: null, canLocate: false }).locate).toBe("none");
    expect(originControlText({ code: "GRU", canLocate: false }).locate).toBe("none");
  });

  it("enquanto procura, o botão diz que está localizando", () => {
    expect(originControlText({ code: null, canLocate: true, locating: true }).locateLabel).toBe("Localizando…");
  });
});

describe("Usar minha localização", () => {
  const at = (latitude: number, longitude: number) => () => Promise.resolve({ latitude, longitude });
  const noFetch = async (): Promise<unknown> => {
    throw new Error("não devia consultar o aeroporto");
  };

  it("arredonda as coordenadas (~10 km) antes de perguntar o aeroporto mais perto", async () => {
    const asked: string[] = [];
    const result = await findNearestAirport({
      getPosition: at(-20.31942, -40.33781),
      fetchJson: async (path) => {
        asked.push(path);
        return { code: "VIX", kind: "airport", city: "Vitória", detail: "Aeroporto de Vitória", country: "BR", km: 9 };
      },
    });
    expect(asked).toEqual(["/api/aeroportos?perto=-20.3,-40.3"]);
    expect(result).toEqual({ status: "found", code: "VIX", label: "Vitória (VIX)" });
  });

  it("cidade com vários aeroportos volta como a cidade inteira", async () => {
    const result = await findNearestAirport({
      getPosition: at(-23.5505, -46.6333),
      fetchJson: async () => ({ code: "SAO", kind: "city", city: "São Paulo", detail: "Todos os aeroportos", country: "BR", km: 12 }),
    });
    expect(result).toEqual({ status: "found", code: "SAO", label: "São Paulo (SAO)" });
  });

  it("permissão negada", async () => {
    const result = await findNearestAirport({ getPosition: () => Promise.reject({ code: 1 }), fetchJson: noFetch });
    expect(result).toEqual({ status: "denied" });
  });

  it("sem sinal ou demorando demais: indisponível, sem consultar aeroporto", async () => {
    for (const code of [2, 3]) {
      expect(await findNearestAirport({ getPosition: () => Promise.reject({ code }), fetchJson: noFetch })).toEqual({ status: "unavailable" });
    }
    expect(await findNearestAirport({ getPosition: () => Promise.reject(new Error("x")), fetchJson: noFetch })).toEqual({ status: "unavailable" });
  });

  it("pedido de permissão ignorado: desiste em vez de carregar para sempre", async () => {
    const result = await findNearestAirport({
      getPosition: () => new Promise(() => {}),
      fetchJson: noFetch,
      giveUp: () => Promise.resolve(),
    });
    expect(result).toEqual({ status: "unavailable" });
  });

  it("nenhum aeroporto por perto", async () => {
    expect(await findNearestAirport({ getPosition: at(-3.1, -60.0), fetchJson: async () => null })).toEqual({ status: "not_found" });
    expect(await findNearestAirport({ getPosition: at(-3.1, -60.0), fetchJson: async () => ({ code: "??" }) })).toEqual({
      status: "not_found",
    });
  });

  it("falha ao consultar: avisa sem inventar origem", async () => {
    const result = await findNearestAirport({
      getPosition: at(-20.3, -40.3),
      fetchJson: async () => {
        throw new Error("offline");
      },
    });
    expect(result).toEqual({ status: "failed" });
  });
});

describe("mensagens da localização", () => {
  it("parado: nada a dizer", () => {
    expect(locateStatusText({ status: "idle" })).toEqual({ text: "", visible: false });
  });

  it("enquanto procura, avisa na tela", () => {
    expect(locateStatusText({ status: "locating" })).toEqual({ text: "Procurando o aeroporto mais perto de você…", visible: true });
  });

  it("achou: anuncia para leitor de tela sem repetir o que o campo já mostra", () => {
    expect(locateStatusText({ status: "found", code: "VIX", label: "Vitória (VIX)" })).toEqual({
      text: "Pronto: saindo de Vitória (VIX).",
      visible: false,
    });
  });

  it("todo erro aparece na tela, diz o próximo passo e não usa jargão técnico", () => {
    const failures: LocateOutcome["status"][] = ["denied", "unsupported", "unavailable", "not_found", "failed"];
    for (const status of failures) {
      if (status === "found") continue;
      const message = locateStatusText({ status });
      expect(message.visible).toBe(true);
      expect(message.text).toMatch(/escolha a cidade na lista\.$/);
      expect(message.text).not.toMatch(/servidor|API|GPS|erro|fonte|cota/i);
    }
  });
});

function parsed(over: Partial<Parsed> = {}): Parsed {
  return {
    intent: "buscar",
    origin: { code: "GRU", label: "São Paulo (GRU)" },
    originFromHome: true,
    destination: { code: "LIS", label: "Lisboa (LIS)" },
    departDate: null,
    returnDate: null,
    dateWindow: { from: "2026-12-01", to: "2026-12-31" },
    period: { fromMonth: "2026-12", toMonth: "2026-12" },
    duration: null,
    tripType: "ida",
    directOnly: false,
    maxPrice: null,
    cabin: null,
    program: null,
    prefersMiles: false,
    followUp: false,
    missing: [],
    ambiguous: [],
    assumed: ["só ida"],
    ...over,
  };
}

describe("trocar a origem com a conversa aberta", () => {
  it("refaz a última busca saindo da nova cidade", () => {
    expect(shouldReaskForOrigin(parsed(), "VIX")).toBe(true);
    expect(shouldReaskForOrigin(parsed({ intent: "ferias" }), "VIX")).toBe(true);
    expect(shouldReaskForOrigin(parsed({ intent: "explorar", destination: null }), "VIX")).toBe(true);
  });

  it("mesma origem: nada a refazer", () => {
    expect(shouldReaskForOrigin(parsed(), "GRU")).toBe(false);
  });

  it("responde a pergunta pendente 'de onde você sai?'", () => {
    expect(shouldReaskForOrigin(parsed({ origin: null, originFromHome: false, missing: ["origem"] }), "CNF")).toBe(true);
  });

  it("não refaz pedidos que não dependem da origem", () => {
    for (const intent of ["simulador", "parceiros", "ajuda", null] as const) {
      expect(shouldReaskForOrigin(parsed({ intent }), "VIX")).toBe(false);
    }
  });

  it("sem conversa ou código inválido, só guarda a escolha", () => {
    expect(shouldReaskForOrigin(null, "VIX")).toBe(false);
    expect(shouldReaskForOrigin(undefined, "VIX")).toBe(false);
    expect(shouldReaskForOrigin(parsed(), "vitória")).toBe(false);
  });

  const today = new Date("2026-11-27T12:00:00Z");

  it("a frase da troca refaz a mesma busca saindo da nova cidade (destino e época mantidos)", () => {
    const first = parse("Lisboa em dezembro", { today, home: "GRU" });
    expect(first.origin?.code).toBe("GRU");
    const again = parse(reaskOriginText("VIX"), { today, home: "VIX", previous: first });
    expect(again.origin?.code).toBe("VIX");
    expect(again.destination?.code).toBe(first.destination?.code);
    expect(again.dateWindow).toEqual(first.dateWindow);
    expect(again.intent).toBe(first.intent);
    expect(again.missing).not.toContain("origem");
  });

  it("a frase da troca responde a pergunta 'de onde você sai?'", () => {
    const first = parse("Lisboa em dezembro", { today, home: null });
    expect(first.missing).toContain("origem");
    const again = parse(reaskOriginText("CNF"), { today, home: "CNF", previous: first });
    expect(again.origin?.code).toBe("CNF");
    expect(again.destination?.code).toBe("LIS");
    expect(again.missing).not.toContain("origem");
  });
});
