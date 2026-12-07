import { describe, expect, it } from "vitest";
import { parsedAlertDraftSchema } from "@/core/contracts";
import type { Parsed } from "@/core/assistant/parse";
import type { AssistantReply } from "@/core/assistant/reply";
import { buildAssistantAlertDraft, buildFlexAlertDraft } from "./assistantAlertDraft";

const NOW = new Date("2026-11-28T15:00:00Z");

function baseParsed(overrides?: Partial<Parsed>): Parsed {
  return {
    intent: "buscar",
    origin: { code: "SAO", label: "São Paulo (SAO)" },
    originFromHome: true,
    destination: { code: "LIS", label: "Lisboa (LIS)" },
    departDate: null,
    returnDate: null,
    dateWindow: null,
    period: { fromMonth: "2026-12", toMonth: "2026-12" },
    duration: null,
    tripType: "ida",
    directOnly: false,
    maxPrice: null,
    cabin: "economy",
    program: null,
    prefersMiles: false,
    followUp: false,
    missing: [],
    ambiguous: [],
    assumed: [],
    ...overrides,
  };
}

function baseReply(overrides?: Partial<AssistantReply>): AssistantReply {
  return {
    parsed: baseParsed(),
    summary: "São Paulo → Lisboa · dez/2026",
    text: "Encontrei boas tarifas para Lisboa em dezembro.",
    question: null,
    assumptions: null,
    cards: [
      { title: "03/dez", subtitle: "menor preço do dia", price: "R$ 1.943", href: "/busca?from=GRU&to=LIS" },
      { title: "08/dez", subtitle: "menor preço do dia", price: "R$ 2.150", href: "/busca?from=GRU&to=LIS" },
    ],
    link: null,
    milesRef: null,
    refresh: null,
    suggestions: [],
    ...overrides,
  };
}

describe("buildAssistantAlertDraft", () => {
  it("converte uma resposta concreta com código metropolitano em alerta válido (95% da menor tarifa)", () => {
    const watch = buildAssistantAlertDraft(baseReply(), NOW);
    expect(watch).not.toBeNull();
    expect(watch?.draft.originIatas).toEqual(["GRU"]);
    expect(watch?.draft.destinationIatas).toEqual(["LIS"]);
    expect(watch?.draft.departFrom).toBe("2026-12-01");
    expect(watch?.draft.departTo).toBe("2026-12-31");
    expect(watch?.draft.cabins).toEqual(["economy"]);
    expect(watch?.draft.maxCashBrl).toBe(Math.round(1943 * 0.95));
    expect(parsedAlertDraftSchema.safeParse(watch?.draft).success).toBe(true);
    expect(watch?.summary).toContain("GRU");
    expect(watch?.summary).toContain("LIS");
  });

  it("respeita maxPrice explícito e normaliza programas da resposta", () => {
    const watch = buildAssistantAlertDraft(
      baseReply({
        parsed: baseParsed({ maxPrice: 1800, cabin: "business", program: "latampass" }),
      }),
      NOW,
    );
    expect(watch?.draft.maxCashBrl).toBe(1800);
    expect(watch?.draft.cabins).toEqual(["business"]);
    expect(watch?.draft.programs).toEqual(["latam_pass"]);
    expect(parsedAlertDraftSchema.safeParse(watch?.draft).success).toBe(true);
    expect(watch?.thresholdLabel).toContain("1.800");
  });

  it("retorna null quando ainda falta confirmação (question) ou intenção não é rota", () => {
    expect(
      buildAssistantAlertDraft(baseReply({ question: { text: "De onde você sai?", options: [] } }), NOW),
    ).toBeNull();
    expect(
      buildAssistantAlertDraft(baseReply({ parsed: baseParsed({ intent: "simulador" }) }), NOW),
    ).toBeNull();
  });
});


describe("buildFlexAlertDraft (P3)", () => {
  it("converte uma pesquisa de /ferias em rascunho de alerta válido com janela mensal e teto em dinheiro", () => {
    const watch = buildFlexAlertDraft(
      {
        origin: "VIX",
        destination: "REC",
        fromMonth: "2027-01",
        toMonth: "2027-03",
        directOnly: true,
        maxPrice: 1200,
      },
      NOW,
    );
    expect(watch).not.toBeNull();
    expect(watch?.draft.originIatas).toEqual(["VIX"]);
    expect(watch?.draft.destinationIatas).toEqual(["REC"]);
    expect(watch?.draft.departFrom).toBe("2027-01-01");
    expect(watch?.draft.departTo).toBe("2027-03-31");
    expect(watch?.draft.directOnly).toBe(true);
    expect(watch?.draft.maxCashBrl).toBe(1200);
    expect(watch?.draft.mode).toBe("cash");
    expect(parsedAlertDraftSchema.safeParse(watch?.draft).success).toBe(true);
  });
});
