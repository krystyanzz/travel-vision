import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openStore } from "../robots/store";
import type { FareObservation } from "../robots/types";
import { parse } from "./parse";
import { buildReply, type AssistantReply } from "./reply";

// Relógio fixo: sexta, 27/11/2026. O assistente recebe a data (contexto do parse e `now`); a busca de voos
// lê o relógio do sistema para não mostrar datas passadas, então ele também fica parado nesta data.
const NOW = new Date("2026-11-27T12:00:00Z");
const now = () => NOW;
const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString().slice(0, 10);
const ctx = { today: NOW, home: "VIX" };
const gru = { today: NOW, home: "GRU" };

beforeEach(() => {
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const cashFare = (origin: string, destination: string, departDate: string, cashAmount: number, more: Partial<FareObservation> = {}): FareObservation => ({
  kind: "cash", origin, destination, departDate, departAt: `${departDate}T22:00:00`, returnDate: null, carrier: "TP", flightNumbers: "TP82",
  stops: 0, durationMin: 590, cabin: "economy", program: null, cashAmount, cashCurrency: "BRL", miles: null, taxesAmount: null, taxesCurrency: null,
  seats: null, availability: "nao_confirmada", deepLink: null, observedAt: NOW.toISOString(), ...more,
});
const storeWith = (fares: FareObservation[]) => {
  const store = openStore(":memory:");
  store.upsertFares("travelpayouts", "g", fares);
  return store;
};
/** GRU → Lisboa: dois dias dentro dos próximos 3 meses (27/11 a 27/02) e um mais barato logo depois da janela. */
const gruLisNext3Months = () =>
  storeWith([cashFare("GRU", "LIS", "2026-12-15", 2348), cashFare("GRU", "LIS", "2027-01-20", 1992), cashFare("GRU", "LIS", "2027-02-28", 1400)]);
const allText = (r: AssistantReply) => [r.text, r.milesRef ?? "", ...r.cards.flatMap((c) => [c.title, c.subtitle, c.note ?? ""])].join("\n");

describe("assistente: respostas", () => {
  it("preço numa data: usa só o que está no banco e aponta a mais barata", async () => {
    const store = openStore(":memory:");
    const D = inDays(30);
    const base = { kind: "cash" as const, origin: "VIX", destination: "LIS", departDate: D, returnDate: null, cabin: "economy" as const, program: null, cashCurrency: "BRL",
      miles: null, taxesAmount: null, taxesCurrency: null, seats: null, availability: "nao_confirmada" as const, deepLink: null, observedAt: NOW.toISOString() };
    store.upsertFares("serpapi-google", "g", [
      { ...base, departAt: `${D}T15:25:00`, carrier: "AD", flightNumbers: "AD4281+AD8750", stops: 1, durationMin: 785, cashAmount: 2269 },
      { ...base, departAt: `${D}T12:05:00`, carrier: "LA", flightNumbers: "LA3595+LA8146", stops: 1, durationMin: 915, cashAmount: 2897 },
    ]);
    const r = await buildReply(store, parse(`VIX pra Lisboa dia ${Number(D.slice(8))}/${D.slice(5, 7)}`, ctx), { now });
    expect(r.text).toMatch(/Achei 2 opções reais/);
    expect(r.text).toMatch(/R\$\s?2\.269/);
    expect(r.cards).toHaveLength(2);
    expect(r.link?.href).toContain(`/busca?de=VIX&para=LIS&ida=${D}`);
  });

  it("sem dado: diz que não tem, sem inventar número", async () => {
    const r = await buildReply(openStore(":memory:"), parse("VIX pra Madri dia 10/12", ctx), { now });
    expect(r.text).toMatch(/Ainda não tenho preço real/);
    expect(r.cards.every((c) => c.price === null || /R\$/.test(c.price))).toBe(true);
  });

  it("sem data: não pergunta 'para quando', responde o dia mais barato dos próximos 3 meses e mostra a janela", async () => {
    const r = await buildReply(gruLisNext3Months(), parse("passagem pra Lisboa", gru), { now });
    expect(r.question).toBeNull();
    expect(r.text).not.toMatch(/Para quando/);
    expect(r.text).toMatch(/entre sex, 27\/11 e sáb, 27\/02 é qua, 20\/01: a partir de R\$\s?1\.992 só ida\./);
    expect(r.summary).toContain("entre 27/11 e 27/02");
    expect(r.assumptions).toMatch(/próximos 3 meses/);
    // o dia mais barato fora da janela (28/02) fica de fora
    expect(r.cards.map((c) => c.title)).toEqual(["qua, 20/01", "ter, 15/12"]);
    expect(r.link?.href).toBe("/busca?de=GRU&para=LIS&ida=2027-01-20");
  });

  it("sem data: a atualização em segundo plano cobre os meses com mais dias da janela (até 3 por vez)", async () => {
    // 27/11 a 27/02 pega 4 meses: ficam dezembro, janeiro e fevereiro (27 dias) no lugar dos 4 dias que sobram de novembro
    const live = { PROVIDER_MODE: "live" };
    const r = await buildReply(gruLisNext3Months(), parse("passagem pra Lisboa", gru), { now, canRefresh: true, env: live });
    expect(r.refresh?.url).toBe("/api/calendario?de=GRU&para=LIS&meses=2026-12%2C2027-01%2C2027-02&atualizar=1");
    // janela que cabe em 3 meses continua igual
    const dec = await buildReply(gruLisNext3Months(), parse("passagem pra Lisboa em dezembro", gru), { now, canRefresh: true, env: live });
    expect(dec.refresh?.url).toBe("/api/calendario?de=GRU&para=LIS&meses=2026-12&atualizar=1");
  });

  it("sem data e só direto: o dia mais barato da janela é o de voo direto, nunca uma tarifa com escala", async () => {
    const store = storeWith([
      cashFare("VIX", "SSA", "2026-12-10", 380, { carrier: "G3", flightNumbers: "G31234+G31500", stops: 1, durationMin: 250 }),
      cashFare("VIX", "SSA", "2026-12-12", 520, { carrier: "G3", flightNumbers: "G31236", durationMin: 110 }),
    ]);
    const r = await buildReply(store, parse("voo direto pra salvador", ctx), { now });
    expect(r.summary).toContain("só direto");
    expect(r.text).toMatch(/^O dia mais barato para ir de Vitória a Salvador em voo direto entre sex, 27\/11 e sáb, 27\/02 é sáb, 12\/12: a partir de R\$\s?520 só ida\.$/);
    expect(r.cards.map((c) => [c.title, c.subtitle])).toEqual([["sáb, 12/12", "menor preço do dia em voo direto, só ida"]]);
  });

  it("sem data e com teto: respeita o teto; sem nenhum dia dentro dele, mostra o menor preço dizendo que passa do teto", async () => {
    const within = await buildReply(gruLisNext3Months(), parse("passagem pra Lisboa até R$ 2.000", gru), { now });
    expect(within.text).toMatch(/é qua, 20\/01: a partir de R\$\s?1\.992 só ida\.$/);
    expect(within.cards.map((c) => c.title)).toEqual(["qua, 20/01"]);

    const above = await buildReply(gruLisNext3Months(), parse("passagem pra Lisboa até R$ 1.500", gru), { now });
    expect(above.text).toMatch(/^Entre sex, 27\/11 e sáb, 27\/02, não achei dia por até R\$\s?1\.500 para ir de São Paulo a Lisboa: o mais barato é qua, 20\/01, a partir de R\$\s?1\.992 só ida\.$/);
    expect(above.cards.map((c) => c.title)).toEqual(["qua, 20/01", "ter, 15/12"]);
  });

  it("sem data e em executiva: usa só tarifas dessa cabine; sem nenhuma, diz que ainda não tem em vez de mostrar a econômica", async () => {
    const none = await buildReply(gruLisNext3Months(), parse("executiva pra Lisboa", gru), { now });
    expect(none.text).toBe("Ainda não tenho preço real para Lisboa na executiva entre sex, 27/11 e sáb, 27/02.");
    expect(none.cards).toEqual([]);

    const store = storeWith([cashFare("GRU", "LIS", "2026-12-15", 2348), cashFare("GRU", "LIS", "2027-01-10", 9800, { cabin: "business" })]);
    const business = await buildReply(store, parse("executiva pra Lisboa", gru), { now });
    expect(business.text).toMatch(/^O dia mais barato para ir de São Paulo a Lisboa na executiva entre sex, 27\/11 e sáb, 27\/02 é dom, 10\/01: a partir de R\$\s?9\.800 só ida\.$/);
  });

  it("só com a volta: pergunta o dia da ida e sugere dias antes da volta", async () => {
    const r = await buildReply(openStore(":memory:"), parse("passagem pra lisboa voltando dia 20/12", gru), { now });
    expect(r.text).toBe("Qual é o dia da ida? A volta fica em 20/12.");
    expect(r.suggestions).toEqual(["dia 6/12", "dia 13/12"]);
    // volta perto demais: nenhuma sugestão cai no passado
    const soon = await buildReply(openStore(":memory:"), parse("passagem pra lisboa voltando dia 1/12", gru), { now });
    expect(soon.suggestions).toEqual([]);
  });

  it("milheiro: R$ 35 com 80% de bônus dá R$ 19,44", async () => {
    const t = "quanto vale meu milheiro se paguei R$ 35 com 80% de bônus?";
    const r = await buildReply(openStore(":memory:"), parse(t, ctx), { rawText: t, now });
    expect(r.text).toMatch(/19,44/);
  });

  const gruLis = (D: string) =>
    storeWith([cashFare("GRU", "LIS", D, 2348, { departAt: `${D}T22:00:00`, flightNumbers: "TP82" }), cashFare("GRU", "LIS", D, 2511, { departAt: `${D}T16:20:00`, flightNumbers: "TP88", durationMin: 595 })]);
  const dayOf = (D: string) => `${Number(D.slice(8))}/${D.slice(5, 7)}`;

  it("mostra a referência de milhas uma vez por resposta, sem repetir a mesma faixa em cada cartão", async () => {
    const D = inDays(25);
    const r = await buildReply(gruLis(D), parse(`GRU pra Lisboa dia ${dayOf(D)}`, gru), { now });
    expect(r.cards).toHaveLength(2);
    expect(r.milesRef).toMatch(/TAP Miles&Go/);
    expect(r.cards.some((c) => /TAP Miles&Go/.test(c.note ?? ""))).toBe(false);
  });

  it("quando o cliente pede milhas, a resposta começa pelas milhas e ainda mostra o dinheiro", async () => {
    const D = inDays(25);
    const r = await buildReply(gruLis(D), parse(`milhas pra Lisboa dia ${dayOf(D)}`, gru), { now });
    expect(r.text).toMatch(/^Em milhas/);
    expect(r.text).toMatch(/TAP Miles&Go/);
    expect(r.text).toMatch(/R\$\s?2\.348/);
  });

  it("enquanto pergunta a origem, já adianta a referência em milhas do destino", async () => {
    const r = await buildReply(openStore(":memory:"), parse("milhas pra Lisboa", { today: NOW, home: null }), { now });
    expect(r.text).toMatch(/De onde você sai/);
    expect(r.milesRef).toMatch(/TAP Miles&Go/);
    // sem preço em dinheiro ainda, não há ponto de equilíbrio para mostrar
    expect(r.milesRef).not.toMatch(/milheiro de referência/);
  });

  it("quando o cliente pede milhas e a rota não tem referência, diz isso em vez de inventar", async () => {
    const D = inDays(25);
    const store = storeWith([cashFare("VIX", "SSA", D, 640, { departAt: `${D}T09:00:00`, carrier: "G3", flightNumbers: "G31234", durationMin: 110 })]);
    const r = await buildReply(store, parse(`milhas pra Salvador dia ${dayOf(D)}`, ctx), { now });
    expect(r.milesRef).toBeNull();
    expect(r.text).toMatch(/Ainda não tenho referência em milhas/);
    expect(r.text).toMatch(/R\$\s?640/);
    expect(r.text).not.toMatch(/milheiro de referência/);
  });
});

describe("assistente: ponto de equilíbrio milhas × dinheiro", () => {
  it("uma frase só, com o milheiro de referência do programa e as taxas estimadas da faixa típica", async () => {
    const r = await buildReply(gruLisNext3Months(), parse("passagem pra Lisboa", gru), { now });
    // (R$ 1.992 − R$ 900) × 1.000 ÷ R$ 42 = 26.000 milhas
    expect(r.milesRef).toMatch(
      /^Em milhas: 22\.000 a 60\.000 milhas por trecho · TAP Miles&Go \(faixa típica, assento não confirmado\)\. Com o milheiro de referência da TAP Miles&Go \(R\$\s42\) e ~R\$\s900 de taxas, o resgate só compensa abaixo de ~26 mil milhas por trecho\.$/,
    );
    expect(allText(r).match(/milheiro de referência/g)).toHaveLength(1);
  });

  it("quem pediu milhas lê o ponto de equilíbrio no próprio texto, logo depois do preço em dinheiro", async () => {
    const r = await buildReply(gruLisNext3Months(), parse("milhas pra Lisboa", gru), { now });
    expect(r.milesRef).toBeNull();
    expect(r.text).toMatch(/^Em milhas, a referência é de 22\.000 a 60\.000 milhas por trecho pelo programa TAP Miles&Go/);
    expect(r.text).toMatch(/a partir de R\$\s?1\.992 só ida\. Com o milheiro de referência da TAP Miles&Go \(R\$\s42\) e ~R\$\s900 de taxas, o resgate só compensa abaixo de ~26 mil milhas por trecho\.$/);
    expect(allText(r).match(/milheiro de referência/g)).toHaveLength(1);
  });

  it("data só de ida: compara com as taxas de um trecho só", async () => {
    const r = await buildReply(storeWith([cashFare("GRU", "LIS", "2026-12-15", 2348)]), parse("GRU pra Lisboa dia 15/12", gru), { now });
    expect(r.text).toMatch(/A mais barata: R\$\s?2\.348 \(/);
    // (R$ 2.348 − R$ 900) × 1.000 ÷ R$ 42 = 34.476 milhas
    expect(r.milesRef).toMatch(/Com o milheiro de referência da TAP Miles&Go \(R\$\s42\) e ~R\$\s900 de taxas, o resgate só compensa abaixo de ~34 mil milhas por trecho\.$/);
  });

  it("programa citado sem faixa na econômica e sem cabine pedida: nunca abre com a executiva dele, fica na econômica", async () => {
    const r = await buildReply(gruLisNext3Months(), parse("latam pass pra lisboa", gru), { now });
    expect(r.parsed.cabin).toBeNull();
    expect(r.text).not.toMatch(/executiva|180\.000 a 450\.000/i);
    expect(r.text).toMatch(/^Em milhas, a referência é de 22\.000 a 60\.000 milhas por trecho pelo programa TAP Miles&Go/);
  });

  it("programa citado com cabine pedida: a faixa é a dele, na cabine pedida", async () => {
    const r = await buildReply(gruLisNext3Months(), parse("latam pass pra lisboa na executiva", gru), { now });
    expect(r.text).toMatch(/^Em milhas \(executiva\), a referência é de 180\.000 a 450\.000 milhas por trecho pelo programa LATAM Pass/);
  });

  it("ida e volta: compara com as taxas dos dois trechos e dá o teto por trecho", async () => {
    const store = storeWith([cashFare("GRU", "LIS", "2026-12-15", 2348), cashFare("LIS", "GRU", "2027-01-10", 2100, { flightNumbers: "TP81" })]);
    const r = await buildReply(store, parse("GRU pra Lisboa de 15/12 a 10/01", gru), { now });
    expect(r.text).toMatch(/R\$\s?4\.448 ida e volta/);
    // (R$ 4.448 − 2 × R$ 900) × 1.000 ÷ R$ 42 = 63.047 milhas nos dois trechos → ~31 mil por trecho
    expect(r.milesRef).toMatch(/Com o milheiro de referência da TAP Miles&Go \(R\$\s42\) e ~R\$\s900 de taxas por trecho, resgatar a ida e volta só compensa abaixo de ~31 mil milhas por trecho\.$/);
  });

  it("férias flexíveis: a melhor janela de ida e volta também ganha o ponto de equilíbrio por trecho", async () => {
    const store = storeWith([cashFare("GRU", "LIS", "2027-01-05", 2000), cashFare("LIS", "GRU", "2027-01-19", 1900, { flightNumbers: "TP81" })]);
    const r = await buildReply(store, parse("GRU pra Lisboa em janeiro por 2 semanas", gru), { now });
    expect(r.parsed.intent).toBe("ferias");
    expect(r.text).toMatch(/R\$\s?3\.900 ida e volta/);
    // (R$ 3.900 − 2 × R$ 900) × 1.000 ÷ R$ 42 = 50.000 milhas nos dois trechos → ~25 mil por trecho
    expect(r.milesRef).toMatch(/e ~R\$\s900 de taxas por trecho, resgatar a ida e volta só compensa abaixo de ~25 mil milhas por trecho\.$/);
  });

  it("taxas da referência acima do preço em dinheiro: diz que o resgate não compensa", async () => {
    const r = await buildReply(storeWith([cashFare("GRU", "LIS", "2026-12-15", 850)]), parse("passagem pra Lisboa", gru), { now });
    expect(r.milesRef).toMatch(/Pela referência da TAP Miles&Go, só as taxas do resgate \(~R\$\s900\) já chegam ao preço em dinheiro: o resgate não compensa\.$/);
    expect(r.milesRef).not.toMatch(/só compensa abaixo/);
  });

  it("cidade com vários aeroportos (São Paulo) vale como saída da própria tabela", async () => {
    const r = await buildReply(gruLisNext3Months(), parse("passagem de São Paulo pra Lisboa", { today: NOW, home: null }), { now });
    expect(r.parsed.origin?.code).toBe("SAO");
    expect(r.milesRef).toMatch(/só compensa abaixo de ~26 mil milhas por trecho\.$/);
  });

  it("não compara o que não é comparável: outra cabine ou saída de uma cidade fora da tabela", async () => {
    const business = await buildReply(gruLisNext3Months(), parse("executiva pra Lisboa", gru), { now });
    expect(business.milesRef).toMatch(/executiva/);
    expect(allText(business)).not.toMatch(/milheiro de referência|não compensa/);

    const fromVix = await buildReply(storeWith([cashFare("VIX", "LIS", "2026-12-15", 2600)]), parse("passagem pra Lisboa", ctx), { now });
    expect(fromVix.milesRef).toMatch(/TAP Miles&Go/);
    expect(allText(fromVix)).not.toMatch(/milheiro de referência|não compensa/);
  });
});

describe("assistente: ida e volta sem data (hoje: sexta, 27/11/2026)", () => {
  /** GRU ⇄ Lisboa para 14 a 21 dias. A ida mais barata (28/02, voltando 14/03) cai um dia depois dos próximos 3 meses. */
  const gruLisRoundTrips = () =>
    storeWith([
      cashFare("GRU", "LIS", "2026-12-15", 2348), cashFare("GRU", "LIS", "2027-01-20", 1992), cashFare("GRU", "LIS", "2027-02-28", 1400),
      cashFare("LIS", "GRU", "2027-01-05", 1900, { flightNumbers: "TP81" }), cashFare("LIS", "GRU", "2027-02-05", 2100, { flightNumbers: "TP81" }),
      cashFare("LIS", "GRU", "2027-03-14", 1500, { flightNumbers: "TP81" }),
    ]);

  it("responde a melhor janela de ida e volta dos próximos 3 meses, nunca um preço só de ida", async () => {
    const r = await buildReply(gruLisRoundTrips(), parse("passagem ida e volta pra lisboa", gru), { now });
    expect(r.parsed.intent).toBe("ferias");
    expect(r.question).toBeNull();
    expect(r.summary).toBe("Entendi: São Paulo (GRU) → Lisboa (LIS) · entre 27/11 e 27/02 · ficando 14 a 21 dias");
    expect(r.assumptions).toMatch(/próximos 3 meses, de 14 a 21 dias/);
    expect(r.text).toMatch(/^A melhor janela que encontrei para ficar 14 a 21 dias em Lisboa é qua, 20\/01 → sex, 5\/02 \(16 dias\): R\$\s?4\.092 ida e volta, TAP Air Portugal\.$/);
    expect(allText(r)).not.toMatch(/só ida/);
    // a ida de 28/02, a mais barata, fica fora da janela de 27/11 a 27/02
    expect(r.cards.map((c) => c.title)).toEqual(["qua, 20/01 → sex, 5/02", "ter, 15/12 → ter, 5/01"]);
    // (R$ 4.092 − 2 × R$ 900) × 1.000 ÷ R$ 42 = 54.571 milhas nos dois trechos → ~27 mil por trecho
    expect(r.milesRef).toMatch(/e ~R\$\s900 de taxas por trecho, resgatar a ida e volta só compensa abaixo de ~27 mil milhas por trecho\.$/);
    expect(allText(r).match(/milheiro de referência/g)).toHaveLength(1);
  });

  it("quem pediu milhas lê a referência, o preço de ida e volta e o ponto de equilíbrio por trecho no texto", async () => {
    const r = await buildReply(gruLisRoundTrips(), parse("milhas ida e volta pra lisboa", gru), { now });
    expect(r.milesRef).toBeNull();
    expect(r.text).toMatch(/^Em milhas, a referência é de 22\.000 a 60\.000 milhas por trecho pelo programa TAP Miles&Go/);
    expect(r.text).toMatch(/R\$\s?4\.092 ida e volta, TAP Air Portugal\. Com o milheiro de referência da TAP Miles&Go \(R\$\s42\) e ~R\$\s900 de taxas por trecho, resgatar a ida e volta só compensa abaixo de ~27 mil milhas por trecho\.$/);
    expect(r.text).not.toMatch(/só ida/);
  });

  it("em executiva, avisa que o preço por período é o menor de qualquer cabine", async () => {
    const r = await buildReply(gruLisRoundTrips(), parse("executiva ida e volta pra lisboa", gru), { now });
    expect(r.parsed.intent).toBe("ferias");
    expect(r.text).toMatch(/R\$\s?4\.092 ida e volta, TAP Air Portugal \(menor preço em qualquer cabine, não só na executiva\)\.$/);
    expect(allText(r)).not.toMatch(/milheiro de referência|não compensa/);
  });
});
