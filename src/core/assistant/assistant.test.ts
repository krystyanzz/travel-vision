import { describe, expect, it } from "vitest";
import { CITY_ALIASES } from "./lexicon";
import { CORPUS, type Expect } from "./corpus";
import { assumptions, nextQuestion, summary } from "./describe";
import { parse, type Parsed } from "./parse";
import { place } from "../airportsDb";

const ctx = { today: new Date("2026-11-05T12:00:00Z"), home: "VIX" };

function view(p: Parsed): Required<Expect> {
  return {
    i: p.intent, o: p.origin?.code ?? "", d: p.destination?.code ?? null, ida: p.departDate, volta: p.returnDate,
    jan: p.dateWindow ? `${p.dateWindow.from}..${p.dateWindow.to}` : "", per: p.period ? `${p.period.fromMonth}..${p.period.toMonth}` : "",
    dur: p.duration ? `${p.duration.min}-${p.duration.max}` : "", dir: p.directOnly, teto: p.maxPrice ?? 0, tipo: p.tripType ?? "",
    prog: p.program ?? "", falta: p.missing[0] ?? "", amb: p.ambiguous.map((a) => a.text).join(","), seg: p.followUp,
  };
}

function run(text: string, before?: string) {
  const previous = before ? parse(before, ctx) : null;
  return parse(text, { ...ctx, previous });
}

describe("assistante: banco de frases", () => {
  const results = CORPUS.map(([text, exp, before]) => {
    const got = view(run(text, before));
    const wrong = (Object.keys(exp) as (keyof Expect)[]).filter((k) => got[k] !== exp[k]);
    return { text, exp, got, wrong };
  });
  const failures = results.filter((r) => r.wrong.length);
  const rate = 1 - failures.length / results.length;

  it("tem pelo menos 150 frases", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(150);
  });

  it("entende pelo menos 90% das frases", () => {
    if (failures.length) {
      console.log(
        `Acerto: ${(rate * 100).toFixed(1)}% (${results.length - failures.length}/${results.length})\n` +
          failures.map((f) => `  ✗ "${f.text}"\n    ${f.wrong.map((k) => `${k}: esperado ${JSON.stringify(f.exp[k])}, veio ${JSON.stringify(f.got[k])}`).join(" · ")}`).join("\n"),
      );
    }
    expect(rate).toBeGreaterThanOrEqual(0.9);
  });
});

describe("assistente: regras", () => {
  it("todo apelido de cidade aponta para um lugar da base", () => {
    const broken = Object.entries(CITY_ALIASES).filter(([, code]) => !place(code)).map(([k, c]) => `${k}→${c}`);
    expect(broken).toEqual([]);
  });

  it("'se for' não vira Fortaleza (FOR), mas 'FOR' em maiúsculas vira", () => {
    expect(run("e se for em julho?", "VIX pra Lisboa dia 10/12").destination?.code).toBe("LIS");
    expect(run("VIX pra FOR dia 10/12").destination?.code).toBe("FOR");
  });

  it("'no natal' é época; 'pra natal' é a cidade", () => {
    expect(run("lisboa no natal").destination?.code).toBe("LIS");
    expect(run("voo pra natal dia 10/12").destination?.code).toBe("NAT");
  });

  it("lembra o destino anterior quando o usuário responde apenas a origem (e depois a data)", () => {
    const noHome = { today: ctx.today, home: null };
    const t1 = parse("milhas pra Lisboa", noHome);
    expect(t1.destination?.code).toBe("LIS");
    expect(t1.missing[0]).toBe("origem");

    const t2 = parse("guarulhos", { ...noHome, previous: t1 });
    expect(t2.followUp).toBe(true);
    expect(t2.origin?.code).toBe("GRU");
    expect(t2.destination?.code).toBe("LIS");
    // sem data já dá para buscar: a janela presumida (próximos 3 meses) segue na conversa
    expect(t2.missing).toEqual([]);
    expect(t2.dateWindow).toEqual({ from: "2026-11-05", to: "2027-02-05" });

    const t3 = parse("em dezembro", { ...noHome, previous: t2 });
    expect(t3.followUp).toBe(true);
    expect(t3.origin?.code).toBe("GRU");
    expect(t3.destination?.code).toBe("LIS");
    expect(t3.missing).toEqual([]);
    expect(t3.dateWindow).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("lembra o contexto também quando o usuário responde 'saindo de curitiba'", () => {
    const noHome = { today: ctx.today, home: null };
    const t1 = parse("passagem pra madri em dezembro", noHome);
    expect(t1.missing[0]).toBe("origem");

    const t2 = parse("saindo de curitiba", { ...noHome, previous: t1 });
    expect(t2.followUp).toBe(true);
    expect(t2.origin?.code).toBe("CWB");
    expect(t2.destination?.code).toBe("MAD");
    expect(t2.missing).toEqual([]);
  });

  it("resumo sem origem não mostra '?' para o cliente", () => {
    const noHome = { today: ctx.today, home: null };
    expect(summary(parse("passagem pra Lisboa dia 10/12", noHome))).toBe("Entendi: para Lisboa (LIS) · 10/12 · só ida");
    expect(summary(parse("voos de vitória", noHome))).toBe("Entendi: saindo de Vitória (VIX) · só ida");
  });

  it("resumo não antecipa o primeiro aeroporto quando o destino ainda está ambíguo", () => {
    const p = parse("voos para san jose dia 10/01/2027", { today: ctx.today, home: "GRU" });
    expect(p.ambiguous.length).toBeGreaterThan(0);
    const s = summary(p);
    expect(s).toContain('"san jose"');
    expect(s).not.toContain("(SJC)");
  });

  it("entende que o cliente quer milhas quando fala em milhas ou pontos", () => {
    const noHome = { today: ctx.today, home: null };
    expect(parse("milhas pra Lisboa", noHome).prefersMiles).toBe(true);
    expect(parse("quantos pontos pra Madri em março?", noHome).prefersMiles).toBe(true);
    expect(parse("passagem pra Lisboa", noHome).prefersMiles).toBe(false);
    expect(summary(parse("milhas pra Lisboa", noHome))).toBe("Entendi: para Lisboa (LIS) · entre 5/11 e 5/02 · só ida · em milhas");
  });

  it("a preferência por milhas continua na resposta seguinte da conversa", () => {
    const noHome = { today: ctx.today, home: null };
    const t1 = parse("milhas pra Lisboa", noHome);
    const t2 = parse("guarulhos", { ...noHome, previous: t1 });
    expect(t2.prefersMiles).toBe(true);
  });

  it("não chuta escondido: o que presume aparece no resumo e no aviso; o que não entende, pergunta", () => {
    const p = run("passagem pra lisboa");
    expect(nextQuestion(p)).toBeNull();
    expect(summary(p)).toBe("Entendi: Vitória (VIX) → Lisboa (LIS) · entre 5/11 e 5/02 · só ida");
    expect(assumptions(p)).toBe("Considerei saindo de Vitória (VIX), só ida, próximos 3 meses. É só me dizer se quiser outra coisa.");
    expect(summary(run("VIX pra Lisboa dia 10/12"))).toBe("Entendi: Vitória (VIX) → Lisboa (LIS) · 10/12 · só ida");
    expect(nextQuestion(run("asdfgh"))?.text).toMatch(/Não entendi/);
  });
});

describe("assistente: pedido sem data (hoje: sexta, 27/11/2026)", () => {
  const today = new Date("2026-11-27T12:00:00Z");
  const next3Months = { from: "2026-11-27", to: "2027-02-27" };

  it("com destino e sem data, não pergunta 'para quando': presume os próximos 3 meses a partir de hoje e avisa", () => {
    for (const text of ["milhas pra Lisboa", "passagem pra Madri"]) {
      const p = parse(text, { today, home: "GRU" });
      expect(p.intent).toBe("buscar");
      expect(p.dateWindow).toEqual(next3Months);
      expect(p.missing).toEqual([]);
      expect(p.assumed).toContain("próximos 3 meses");
      expect(nextQuestion(p)).toBeNull();
      expect(assumptions(p)).toMatch(/próximos 3 meses/);
    }
    expect(summary(parse("milhas pra Lisboa", { today, home: "GRU" }))).toMatch(/→ Lisboa \(LIS\) · entre 27\/11 e 27\/02 · só ida · em milhas$/);
  });

  it("origem ausente continua perguntada, e o resumo mostra a janela sem '?'", () => {
    const p = parse("passagem pra Madri", { today, home: null });
    expect(p.missing).toEqual(["origem"]);
    expect(p.dateWindow).toEqual(next3Months);
    expect(nextQuestion(p)?.text).toBe("De onde você sai?");
    expect(summary(p)).toBe("Entendi: para Madri (MAD) · entre 27/11 e 27/02 · só ida");
  });

  it("sem destino, pergunta o destino e não presume janela ainda", () => {
    const p = parse("quanto fica uma passagem?", { today, home: "GRU" });
    expect(p.missing).toEqual(["destino"]);
    expect(p.dateWindow).toBeNull();
    expect(p.assumed).not.toContain("próximos 3 meses");
  });

  it("só com a data de volta, não inventa a ida: pergunta a ida e guarda a volta para a resposta", () => {
    const p = parse("passagem pra lisboa voltando dia 20/12", { today, home: "GRU" });
    expect(p.returnDate).toBe("2026-12-20");
    expect(p.dateWindow).toBeNull();
    expect(p.missing).toEqual(["data"]);
    expect(nextQuestion(p)?.text).toBe("Qual é o dia da ida? A volta fica em 20/12.");
    const next = parse("dia 10/12", { today, home: "GRU", previous: p });
    expect([next.departDate, next.returnDate, next.tripType, next.missing]).toEqual(["2026-12-10", "2026-12-20", "ida_e_volta", []]);
  });

  it("ida e volta sem data: vira férias nos próximos 3 meses (14 a 21 dias), o mesmo caminho da janela dita pelo cliente", () => {
    for (const text of ["passagem ida e volta pra lisboa", "milhas ida e volta pra lisboa"]) {
      const p = parse(text, { today, home: "GRU" });
      expect(p.intent).toBe("ferias");
      expect(p.tripType).toBe("ida_e_volta");
      expect(p.dateWindow).toEqual(next3Months);
      expect(p.duration).toEqual({ min: 14, max: 21 });
      expect(p.missing).toEqual([]);
      expect(p.assumed).toEqual(["próximos 3 meses", "de 14 a 21 dias"]);
    }
    const p = parse("passagem ida e volta pra lisboa", { today, home: "GRU" });
    expect(summary(p)).toBe("Entendi: São Paulo (GRU) → Lisboa (LIS) · entre 27/11 e 27/02 · ficando 14 a 21 dias");
    expect(assumptions(p)).toBe("Considerei saindo de São Paulo (GRU), próximos 3 meses, de 14 a 21 dias. É só me dizer se quiser outra coisa.");
    expect(parse("passagem ida e volta pra lisboa em janeiro", { today, home: "GRU" }).intent).toBe("ferias");
  });

  it("depois da ida e volta presumida, 'e só ida?' volta ao dia mais barato só de ida, sem a duração presumida", () => {
    const t1 = parse("passagem ida e volta pra lisboa", { today, home: "GRU" });
    const t2 = parse("e só ida?", { today, home: "GRU", previous: t1 });
    expect(t2.intent).toBe("buscar");
    expect(t2.tripType).toBe("ida");
    expect(t2.duration).toBeNull();
    expect(t2.dateWindow).toEqual(next3Months);
    expect(summary(t2)).toBe("Entendi: São Paulo (GRU) → Lisboa (LIS) · entre 27/11 e 27/02 · só ida");
  });

  it("depois da janela presumida, quem diz só a volta recebe a pergunta da ida, e a volta não some numa busca de férias", () => {
    for (const first of ["passagem pra lisboa", "passagem ida e volta pra lisboa"]) {
      const t1 = parse(first, { today, home: "GRU" });
      const t2 = parse("e a volta dia 30/01?", { today, home: "GRU", previous: t1 });
      expect(t2.followUp).toBe(true);
      expect(t2.intent).toBe("buscar");
      expect(t2.returnDate).toBe("2027-01-30");
      expect(t2.dateWindow).toBeNull();
      expect(t2.duration).toBeNull();
      expect(t2.missing).toEqual(["data"]);
      expect(t2.assumed).not.toContain("próximos 3 meses");
      expect(nextQuestion(t2)?.text).toBe("Qual é o dia da ida? A volta fica em 30/01.");

      const t3 = parse("dia 20/01", { today, home: "GRU", previous: t2 });
      expect([t3.intent, t3.departDate, t3.returnDate, t3.missing]).toEqual(["buscar", "2027-01-20", "2027-01-30", []]);
    }
  });

  it("no fim do mês, a janela termina no último dia que existe (30/11 → 28/02)", () => {
    const p = parse("passagem pra Lisboa", { today: new Date("2026-11-30T12:00:00Z"), home: "GRU" });
    expect(p.dateWindow).toEqual({ from: "2026-11-30", to: "2027-02-28" });
  });

  it("a janela presumida segue avisada na conversa; a data que o cliente disser a substitui", () => {
    const noHome = { today, home: null };
    const t1 = parse("passagem pra Lisboa", noHome);
    const t2 = parse("guarulhos", { ...noHome, previous: t1 });
    expect(t2.dateWindow).toEqual(next3Months);
    expect(t2.assumed).toContain("próximos 3 meses");

    const t3 = parse("e pra Porto?", { ...noHome, previous: t2 });
    expect(t3.destination?.code).toBe("OPO");
    expect(t3.dateWindow).toEqual(next3Months);
    expect(t3.assumed).toContain("próximos 3 meses");

    const t4 = parse("em janeiro", { ...noHome, previous: t3 });
    expect(t4.dateWindow).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(t4.assumed).not.toContain("próximos 3 meses");
  });
});
