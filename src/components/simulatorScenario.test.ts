import { comparatorCost } from "./simulatorScenario";
import { describe, expect, it } from "vitest";
import { breakEvenMiles } from "@/core/cpm/breakEven";
import { estimateSweetSpotCost, SWEET_SPOTS, type SweetSpot } from "@/core/miles/sweetSpots";
import {
  breakEvenSentence,
  rangeFit,
  rangeFitSentence,
  readSimulatorScenario,
  reviewedLabel,
  scenarioCpm,
  scenarioSearchParams,
  scenarioTitle,
  simulatorHref,
} from "./simulatorScenario";

const spot = (id: string): SweetSpot => {
  const found = SWEET_SPOTS.find((s) => s.id === id);
  if (!found) throw new Error(`referência ${id} não existe`);
  return found;
};
const iberia = spot("iberia-gru-mad-business");
const params = (qs: string) => new URLSearchParams(qs);

describe("link do Simulador a partir de uma referência", () => {
  it("abre o Simulador com programa, milhas e taxas da faixa típica", () => {
    const href = simulatorHref(iberia);
    expect(href.startsWith("/simulador?programa=avios&milhas=42500&taxas=1500")).toBe(true);
    expect(new URL(href, "http://x").searchParams.get("ref")).toBe("iberia-gru-mad-business");
  });

  it("leva o milheiro só quando o cliente informou o dele", () => {
    expect(new URL(simulatorHref(iberia), "http://x").searchParams.has("milheiro")).toBe(false);
    expect(new URL(simulatorHref(iberia, 20.456), "http://x").searchParams.get("milheiro")).toBe("20.46");
    expect(new URL(simulatorHref(iberia, 0), "http://x").searchParams.has("milheiro")).toBe(false);
  });

  it("só leva números do cenário, nada de dado pessoal", () => {
    const keys = [...new URL(simulatorHref(iberia, 18), "http://x").searchParams.keys()];
    expect(keys.sort()).toEqual(["milhas", "milheiro", "programa", "ref", "taxas"]);
  });
});

describe("leitura dos parâmetros no Simulador", () => {
  it("o link gerado volta como o mesmo cenário", () => {
    const scenario = readSimulatorScenario(new URL(simulatorHref(iberia, 18), "http://x").searchParams);
    expect(scenario).toEqual({
      reference: iberia,
      programLabel: "Iberia Plus (Avios)",
      miles: 42_500,
      taxesBrl: 1_500,
      cpmBrl: 18,
    });
  });

  it("o exemplo sem ref (programa + milhas) encontra a faixa típica que contém as milhas", () => {
    const scenario = readSimulatorScenario(params("programa=avios&milhas=42500&taxas=1500"));
    expect(scenario?.reference?.id).toBe("iberia-gru-mad-business");
    expect(scenario?.miles).toBe(42_500);
    expect(scenario?.taxesBrl).toBe(1_500);
  });

  it("não chuta a referência quando duas faixas do programa servem", () => {
    const scenario = readSimulatorScenario(params("programa=aeroplan&milhas=80000"));
    expect(scenario?.reference).toBeNull();
    expect(scenario?.programLabel).toBe("Air Canada Aeroplan");
    expect(scenario?.miles).toBe(80_000);
  });

  it("valores inválidos ficam de fora (o campo volta ao padrão editável)", () => {
    const scenario = readSimulatorScenario(params("ref=iberia-gru-mad-business&milhas=-5&taxas=abc&milheiro=0"));
    expect(scenario).toEqual({ reference: iberia, programLabel: "Iberia Plus (Avios)", miles: null, taxesBrl: null, cpmBrl: null });
  });

  it("aceita decimal com vírgula nas taxas e no milheiro", () => {
    const scenario = readSimulatorScenario(params("milhas=70000&taxas=280,50&milheiro=17,5"));
    expect(scenario).toMatchObject({ miles: 70_000, taxesBrl: 280.5, cpmBrl: 17.5 });
  });

  it("programa desconhecido não vira texto na página", () => {
    const scenario = readSimulatorScenario(params("programa=Promo%20Falsa&milhas=1000"));
    expect(scenario?.programLabel).toBeNull();
    expect(scenario?.reference).toBeNull();
  });

  it("sem parâmetros do Simulador não há cenário", () => {
    expect(readSimulatorScenario(params(""))).toBeNull();
    expect(readSimulatorScenario(params("utm_source=newsletter&programa=desconhecido"))).toBeNull();
  });
});

describe("título do cenário", () => {
  it("referência com faixa típica", () => {
    const scenario = readSimulatorScenario(params("programa=avios&milhas=42500&taxas=1500"));
    expect(scenario && scenarioTitle(scenario)).toBe("Cenário da referência Iberia Plus (Avios) · faixa típica 42.500–68.000 milhas");
  });

  it("sem referência reconhecida, não inventa faixa", () => {
    expect(scenarioTitle({ reference: null, programLabel: "Air Canada Aeroplan", miles: 80_000, taxesBrl: null, cpmBrl: null })).toBe(
      "Cenário pré-preenchido · Air Canada Aeroplan",
    );
    expect(scenarioTitle({ reference: null, programLabel: null, miles: 80_000, taxesBrl: null, cpmBrl: null })).toBe(
      "Cenário pré-preenchido",
    );
  });

  it("mês de revisão da tabela", () => {
    expect(reviewedLabel("2026-11")).toBe("nov/2026");
    expect(reviewedLabel("2026-13")).toBeNull();
    expect(reviewedLabel("")).toBeNull();
  });
});

describe("faixa típica diante do ponto de equilíbrio", () => {
  const range = { from: iberia.typicalMilesFrom, to: iberia.typicalMilesTo };
  const be = (cashBrl: number, cpmBrl = 20) => breakEvenMiles({ cashBrl, taxesBrl: 1_500, cpmBrl });

  it("classifica a faixa inteira, parte dela ou nada", () => {
    expect(rangeFit(range, be(8_000))).toBe("all"); // teto 325.000
    expect(rangeFit(range, be(2_500))).toBe("part"); // teto 50.000
    expect(rangeFit(range, be(2_000))).toBe("none"); // teto 25.000
    expect(rangeFit(range, be(1_000))).toBe("none"); // taxas passam o preço
    expect(rangeFit(range, be(2_500, 0))).toBe("all"); // milhas sem custo
    expect(rangeFit(range, null)).toBeNull();
  });

  it("frases sempre no condicional: estimativa, nunca assento garantido", () => {
    expect(breakEvenSentence({ kind: "ceiling", miles: 50_000 })).toBe(
      "Ponto de equilíbrio: com esse preço e o seu milheiro, emitir compensa até 50.000 milhas (mais as taxas).",
    );
    expect(breakEvenSentence({ kind: "never" })).toContain("não compensa");
    expect(breakEvenSentence({ kind: "always" })).toContain("sem custo");
    expect(rangeFitSentence(range, { kind: "ceiling", miles: 50_000 })).toBe(
      "Só o começo da faixa típica compensaria: até 50.000 milhas.",
    );
    expect(rangeFitSentence(range, { kind: "ceiling", miles: 325_000 })).toBe(
      "Toda a faixa típica (42.500–68.000 milhas) compensaria.",
    );
    expect(rangeFitSentence(range, { kind: "always" })).toBe("Toda a faixa típica (42.500–68.000 milhas) compensaria.");
    expect(rangeFitSentence(range, { kind: "ceiling", miles: 25_000 })).toBe(
      "A faixa típica começa em 42.500 milhas, acima do equilíbrio: pagar em dinheiro tende a valer mais.",
    );
    // taxas acima do preço: a frase do equilíbrio já diz tudo
    expect(rangeFitSentence(range, { kind: "never" })).toBeNull();
    expect(rangeFitSentence(range, null)).toBeNull();
  });
});

const query = (href: string) => params(href.split("?")[1] ?? "");

describe("chave do cenário (só os parâmetros do Simulador)", () => {
  it("o link gerado vira o mesmo cenário depois de filtrado", () => {
    const href = simulatorHref(iberia, 18);
    expect(readSimulatorScenario(scenarioSearchParams(query(href)))).toEqual(readSimulatorScenario(query(href)));
  });

  it("extras da URL não mudam a chave (o que foi digitado não se perde)", () => {
    const plain = scenarioSearchParams(params("programa=avios&milhas=42500&taxas=1500")).toString();
    const withUtm = scenarioSearchParams(params("utm_source=newsletter&taxas=1500&milhas=42500&programa=avios")).toString();
    expect(withUtm).toBe(plain);
  });

  it("parâmetro repetido usa o primeiro valor", () => {
    expect(scenarioSearchParams(params("milhas=42500&milhas=1&taxas=1500")).toString()).toBe("milhas=42500&taxas=1500");
  });

  it("sem parâmetros, nada de cenário", () => {
    expect(scenarioSearchParams(params("")).toString()).toBe("");
    expect(readSimulatorScenario(scenarioSearchParams(params("")))).toBeNull();
  });
});

describe("milheiro usado no cenário", () => {
  it("o do cliente, quando veio no link", () => {
    const scenario = readSimulatorScenario(query(simulatorHref(iberia, 18)));
    expect(scenario && scenarioCpm(scenario)).toEqual({ cpmBrl: 18, basis: "user" });
  });

  it("sem o do cliente, o milheiro de referência do programa (o mesmo do cartão no Explorar)", () => {
    const scenario = readSimulatorScenario(query(simulatorHref(iberia)));
    expect(scenario && scenarioCpm(scenario)).toEqual({ cpmBrl: estimateSweetSpotCost(iberia, null).cpmBrl, basis: "benchmark" });
  });

  it("sem referência nem milheiro, não inventa (o Simulador usa a simulação de transferência)", () => {
    expect(scenarioCpm({ reference: null, programLabel: null, miles: 80_000, taxesBrl: null, cpmBrl: null })).toBeNull();
  });
});

it("só aceita custo zero explícito no comparador", () => {
  expect(comparatorCost(null, null, 0)).toBe("");
  expect(comparatorCost(null, null, undefined)).toBe("");
  expect(comparatorCost("0", null, undefined)).toBe("0");
  expect(comparatorCost(null, 30, 0)).toBe("30");
});
