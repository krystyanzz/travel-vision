import { describe, expect, it } from "vitest";
import { parse, type Parsed } from "@/core/assistant/parse";
import {
  conversationOrigin,
  originChangePlan,
  previousForHome,
  reaskOriginText,
  typedOriginCode,
  unknownOriginText,
  withOrigin,
} from "./originConversation";

// Data de referência dos exemplos: 2026-11-27 (nada aqui lê o relógio real).
const today = new Date("2026-11-27T12:00:00Z");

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
  it("busca e férias: refaz a pergunta saindo da nova cidade", () => {
    expect(originChangePlan(parsed(), "VIX")).toEqual({ kind: "reask", text: reaskOriginText("VIX") });
    expect(originChangePlan(parsed({ intent: "ferias" }), "vix")).toEqual({ kind: "reask", text: reaskOriginText("VIX") });
  });

  it("explorar: refaz o mesmo pedido com a nova origem, sem mandar frase que o cliente não digitou", () => {
    expect(originChangePlan(parsed({ intent: "explorar", destination: null }), "VIX")).toEqual({ kind: "rebuild", code: "VIX" });
  });

  it("mesma origem: nada a refazer", () => {
    expect(originChangePlan(parsed(), "GRU")).toEqual({ kind: "none" });
    expect(originChangePlan(parsed({ intent: "explorar", destination: null }), "gru")).toEqual({ kind: "none" });
  });

  it("responde a pergunta pendente 'de onde você sai?'", () => {
    expect(originChangePlan(parsed({ origin: null, originFromHome: false, missing: ["origem"] }), "CNF").kind).toBe("reask");
    expect(
      originChangePlan(parsed({ intent: "explorar", destination: null, origin: null, originFromHome: false, missing: ["origem"] }), "CNF").kind,
    ).toBe("rebuild");
  });

  it("não refaz pedidos que não dependem da origem", () => {
    for (const intent of ["simulador", "parceiros", "ajuda", null] as const) {
      expect(originChangePlan(parsed({ intent }), "VIX")).toEqual({ kind: "none" });
    }
  });

  it("sem conversa ou código inválido, só guarda a escolha", () => {
    expect(originChangePlan(null, "VIX")).toEqual({ kind: "none" });
    expect(originChangePlan(undefined, "VIX")).toEqual({ kind: "none" });
    expect(originChangePlan(parsed(), "vitória")).toEqual({ kind: "none" });
  });

  // Ida e volta no parser real: a frase da troca só pode mudar a origem.
  const reaskCases: { intent: "buscar" | "ferias"; text: string }[] = [
    { intent: "buscar", text: "Lisboa em dezembro" },
    { intent: "buscar", text: "milhas pra Lisboa em janeiro" },
    { intent: "buscar", text: "Madri de 10/01 a 20/01" },
    { intent: "ferias", text: "mês mais barato pra Madri" },
    { intent: "ferias", text: "10 dias em Paris em março" },
    { intent: "ferias", text: "executiva pra Lisboa em fevereiro ida e volta até 8000 reais" },
  ];
  for (const { intent, text } of reaskCases) {
    it(`"${text}" (${intent}): a troca mantém intenção, destino e período e só muda a origem`, () => {
      const first = parse(text, { today, home: "GRU" });
      expect(first.intent).toBe(intent);
      expect(first.origin?.code).toBe("GRU");
      expect(originChangePlan(first, "VIX").kind).toBe("reask");
      const again = parse(reaskOriginText("VIX"), { today, home: "VIX", previous: first });
      expect(again.origin?.code).toBe("VIX");
      expect(again.intent).toBe(first.intent);
      expect(again.destination).toEqual(first.destination);
      expect(again.period).toEqual(first.period);
      expect(again.dateWindow).toEqual(first.dateWindow);
      expect(again.departDate).toBe(first.departDate);
      expect(again.returnDate).toBe(first.returnDate);
      expect(again.duration).toEqual(first.duration);
      expect(again.tripType).toBe(first.tripType);
      expect(again.cabin).toBe(first.cabin);
      expect(again.maxPrice).toBe(first.maxPrice);
      expect(again.prefersMiles).toBe(first.prefersMiles);
      expect(again.missing).toEqual(first.missing);
    });
  }

  it("a frase da troca responde a pergunta 'de onde você sai?'", () => {
    const first = parse("Lisboa em dezembro", { today, home: null });
    expect(first.missing).toContain("origem");
    const again = parse(reaskOriginText("CNF"), { today, home: "CNF", previous: first });
    expect(again.origin?.code).toBe("CNF");
    expect(again.destination?.code).toBe("LIS");
    expect(again.missing).not.toContain("origem");
  });

  // Explorar não usa a frase: o parser transformaria "pra onde ir" em "férias sem destino".
  for (const text of ["pra onde ir em dezembro", "destinos baratos em janeiro", "pra onde ir"]) {
    it(`"${text}" (explorar): trocar a origem mantém a lista de destinos`, () => {
      const first = parse(text, { today, home: "GRU" });
      expect(first.intent).toBe("explorar");
      expect(originChangePlan(first, "VIX").kind).toBe("rebuild");
      const rebuilt = withOrigin(first, { code: "VIX", label: "Vitória (VIX)" });
      expect(rebuilt).toEqual({ ...first, origin: { code: "VIX", label: "Vitória (VIX)" }, originFromHome: true });
      // a frase "e saindo de VIX" quebraria o pedido (é por isso que explorar não a usa)
      expect(parse(reaskOriginText("VIX"), { today, home: "VIX", previous: first }).intent).not.toBe("explorar");
      // e a conversa continua da nova origem
      expect(parse("e em março?", { today, home: "VIX", previous: rebuilt }).origin?.code).toBe("VIX");
    });
  }

  it("explorar sem origem: a escolha responde o que faltava", () => {
    const first = parse("pra onde ir em dezembro", { today, home: null });
    expect(first.missing).toEqual(["origem"]);
    const rebuilt = withOrigin(first, { code: "CNF", label: "Belo Horizonte (CNF)" });
    expect(rebuilt.missing).toEqual([]);
    expect(rebuilt.origin?.code).toBe("CNF");
    expect(rebuilt.intent).toBe("explorar");
    expect(rebuilt.period).toEqual(first.period);
  });

  it("não altera o pedido original", () => {
    const first = parsed({ intent: "explorar", destination: null, origin: null, missing: ["origem"] });
    withOrigin(first, { code: "VIX", label: "Vitória (VIX)" });
    expect(first.origin).toBeNull();
    expect(first.missing).toEqual(["origem"]);
  });
});

describe("o 'Saindo de' e a conversa usam a mesma origem", () => {
  it("origem padrão antiga: a continuação sai da origem que está no 'Saindo de'", () => {
    const first = parse("Lisboa em dezembro", { today, home: "GRU" });
    // sem o ajuste, a continuação ficava presa na origem antiga
    expect(parse("e em janeiro?", { today, home: "VIX", previous: first }).origin?.code).toBe("GRU");
    const next = parse("e em janeiro?", { today, home: "VIX", previous: previousForHome(first, "VIX") });
    expect(next.origin?.code).toBe("VIX");
    expect(next.destination?.code).toBe("LIS");
    expect(next.followUp).toBe(true);
  });

  it("origem dita pelo cliente na conversa é mantida", () => {
    const first = parse("de Vitória pra Lisboa em dezembro", { today, home: "GRU" });
    expect(first.originFromHome).toBe(false);
    expect(previousForHome(first, "GRU")).toBe(first);
  });

  it("nada a ajustar sem conversa, sem origem padrão ou com a mesma origem", () => {
    expect(previousForHome(null, "VIX")).toBeNull();
    const first = parsed();
    expect(previousForHome(first, null)).toBe(first);
    expect(previousForHome(first, "GRU")).toBe(first);
  });

  it("origem que o cliente disse na conversa passa a ser a do 'Saindo de'", () => {
    expect(conversationOrigin(parsed({ origin: { code: "VIX", label: "Vitória (VIX)" }, originFromHome: false }))).toBe("VIX");
    expect(conversationOrigin(parse("de Vitória pra Lisboa em dezembro", { today, home: "GRU" }))).toBe("VIX");
  });

  it("resposta à pergunta 'de onde você sai?' também atualiza o 'Saindo de'", () => {
    const first = parse("Lisboa em dezembro", { today, home: null });
    const answer = parse(reaskOriginText("CNF"), { today, home: null, previous: first });
    expect(conversationOrigin(answer)).toBe("CNF");
  });

  it("origem padrão, sem origem ou pedido que não é de rota: não mexe no 'Saindo de'", () => {
    expect(conversationOrigin(parsed())).toBeNull();
    expect(conversationOrigin(parsed({ origin: null, originFromHome: false }))).toBeNull();
    expect(conversationOrigin(parsed({ intent: "simulador", originFromHome: false }))).toBeNull();
    expect(conversationOrigin(null)).toBeNull();
  });
});

describe("código digitado no 'Saindo de' sem escolher na lista", () => {
  it("só aceita um código de aeroporto digitado de propósito (3 letras maiúsculas)", () => {
    expect(typedOriginCode("VIX")).toBe("VIX");
    expect(typedOriginCode(" GRU ")).toBe("GRU");
  });

  it("começo do nome da cidade não vira aeroporto", () => {
    for (const raw of ["vit", "flo", "por", "Rio", "São", "ab", "VIXX", ""]) {
      expect(typedOriginCode(raw)).toBeNull();
    }
  });

  it("explica o próximo passo quando o texto não foi reconhecido", () => {
    expect(unknownOriginText("vit")).toBe("Não encontrei “vit”. Escolha a cidade na lista.");
    expect(unknownOriginText("  ")).toBe("Escolha a cidade na lista.");
  });
});
