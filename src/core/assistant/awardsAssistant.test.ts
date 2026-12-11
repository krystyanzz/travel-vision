import { beforeEach, describe, expect, it } from "vitest";
import { awardHubPlacement } from "../../components/awardHubPlacement";
import type { NormalizedAwardFare, NormalizedCashFare, ProviderCapabilities, ProviderFetchResult } from "../contracts";
import { DealScoringEngine } from "../cpm/engine";
import { MemoryMonitoringRepository } from "../db/memoryRepo";
import { openStore } from "../robots/store";
import {
  clearOnDemandCashCache,
  defaultCashOnDemand,
  legacyCollectAllowed,
  MONTH_CACHE_MAX_ENTRIES,
  OFFLINE_AWARD_CAPABILITIES,
  onDemandCashCacheSize,
  onDemandCashReference,
  ROUND_TRIP_FROM_OUTBOUND_LABEL,
  type AssistantAwardOption,
  type MonthFareFetcher,
} from "./monitoringBridge";
import { parse, type Parsed } from "./parse";
import { awardBreakEvenSentence, breakEvenSentence, buildReply, milesRefForRoute, type AssistantReply } from "./reply";

// Cenário real do usuário (sexta, 11/12/2026, saindo de Vitória): "quero ir pra suíça em março utilizando milhas",
// depois "ida e volta por 7 dias" e "ida e volta por 10 dias". Zero rede: a Award API v2 roda só com as tabelas
// oficiais (capabilities offline) e a Travelpayouts é um dublê injetado.
const NOW = new Date("2026-12-11T12:00:00Z");
const now = () => NOW;
const awards = { capabilities: OFFLINE_AWARD_CAPABILITIES };
const ctx = (previous: Parsed | null = null) => ({ today: NOW, home: "VIX", previous });

const tpFare = (origin: string, destination: string, departDate: string, amount: number, stops = 1): NormalizedCashFare => ({
  kind: "cash",
  providerId: "travelpayouts",
  sourceKey: `${origin}|${destination}|${departDate}|LX`,
  origin,
  destination,
  departDate,
  cabin: "economy",
  price: { amount, currency: "BRL" },
  operatingCarriers: ["LX"],
  flightNumbers: ["LX93"],
  stops,
  availability: "unconfirmed",
  isSynthetic: false,
  observedAt: NOW.toISOString(),
});

/** Dublê da Travelpayouts: VIX ⇄ ZRH sem tarifa; GRU ⇄ ZRH com tarifas reais em março. Registra cada chamada. */
function fakeTravelpayouts(fares: NormalizedCashFare[] = []) {
  const calls: string[] = [];
  const fetcher: MonthFareFetcher = {
    id: "travelpayouts",
    async fetchMonthFares(origin, destination, month): Promise<ProviderFetchResult<NormalizedCashFare>> {
      calls.push(`${origin}-${destination}-${month}`);
      const hits = fares.filter((f) => f.origin === origin && f.destination === destination && f.departDate.startsWith(month));
      const base = { providerId: "travelpayouts", fetchedAt: NOW.toISOString(), apiCallsUsed: 1 };
      return hits.length ? { ...base, status: "OK", fares: hits, partial: false } : { ...base, status: "NO_RESULTS", fares: [], complete: true };
    },
  };
  return { fetcher, calls };
}

const GRU_ZRH_MARCH = [
  tpFare("GRU", "ZRH", "2027-03-05", 3100),
  tpFare("GRU", "ZRH", "2027-03-20", 3400),
  tpFare("ZRH", "GRU", "2027-03-12", 2900),
  tpFare("ZRH", "GRU", "2027-03-15", 2500),
  tpFare("ZRH", "GRU", "2027-03-30", 2700),
];

async function conversation(cashOnDemand: MonthFareFetcher | null) {
  const store = openStore(":memory:");
  const opts = { now, awards, cashOnDemand };
  const p1 = parse("quero ir pra suíça em março utilizando milhas", ctx());
  const r1 = await buildReply(store, p1, opts);
  const p2 = parse("ida e volta por 7 dias", ctx(p1));
  const r2 = await buildReply(store, p2, opts);
  const p3 = parse("ida e volta por 10 dias", ctx(p2));
  const r3 = await buildReply(store, p3, opts);
  return [r1, r2, r3] as const;
}

const banks = (r: AssistantReply) => (r.awardOptions ?? []).flatMap((o) => o.transferBanks.map((b) => b.bankName)).join(" ");

beforeEach(() => clearOnDemandCashCache());

describe("assistente × Award API v2: Suíça em março saindo de Vitória", () => {
  it("só ida: entende Suíça (Zurique), usa a econômica e lista os programas da Award API v2 via hub de São Paulo", async () => {
    const [r1] = await conversation(null);
    expect(r1.parsed.destination?.code).toBe("ZRH");
    expect(r1.parsed.cabin).toBeNull();
    expect(r1.assumptions).toMatch(/Suíça pelo aeroporto de Zurique \(ZRH\)/);

    // nada de jogar só a Executiva do Aeroplan sem o cliente pedir
    expect(r1.text).not.toMatch(/executiva/i);
    expect(r1.text).not.toMatch(/75\.000 a 100\.000/);
    expect(r1.text).toMatch(/^Em milhas \(econômica\), o menor resgate que encontrei é de [\d.]+ milhas só ida pela .+, via hub São Paulo \(GRU\)/);

    const opts = r1.awardOptions ?? [];
    expect(opts.length).toBeGreaterThanOrEqual(2);
    expect(opts.length).toBeLessThanOrEqual(4);
    expect(opts.every((o) => o.cabin === "economy" && o.legs === 1 && o.tripLabel === "só ida" && o.milesTotal === o.milesOneWay)).toBe(true);
    expect(opts.every((o) => o.viaHub === "GRU" && o.origin === "GRU" && o.destination === "ZRH")).toBe(true);
    expect(opts.map((o) => o.milesOneWay)).toEqual([...opts.map((o) => o.milesOneWay)].sort((a, b) => a - b));
    expect(opts.every((o) => o.evidenceLabel === "Tabela oficial · sem assento garantido")).toBe(true);
    // bancos brasileiros à vista para transferir pontos
    expect(banks(r1)).toMatch(/Livelo|Esfera|C6|Itaú/);
    expect(r1.awardLink?.href).toBe("/explorar?de=GRU&conexoes=1");
    expect(r1.suggestions).toEqual(expect.arrayContaining(["e na executiva?", "e saindo de GRU?", "ida e volta por 7 dias"]));
  });

  it("ida e volta por 7 e por 10 dias: total de 2 trechos, texto diferente a cada pedido e nunca igual ao só ida", async () => {
    const [r1, r2, r3] = await conversation(null);
    for (const r of [r2, r3]) {
      expect(r.parsed.intent).toBe("ferias");
      const opts = r.awardOptions ?? [];
      expect(opts.length).toBeGreaterThan(0);
      for (const o of opts) {
        expect(o.legs).toBe(2);
        expect(o.tripLabel).toBe("ida e volta (2 trechos)");
        expect(o.milesTotal).toBe(o.milesOneWay * 2);
        if (o.milesRangeOneWay) expect(o.milesRangeTotal).toEqual({ min: o.milesRangeOneWay.min * 2, max: o.milesRangeOneWay.max * 2 });
      }
      expect(r.text).toMatch(/milhas na ida e volta \(2 trechos de [\d.]+\)/);
      expect(r.text).not.toMatch(/só ida/);
      expect(r.suggestions).toContain("e só ida?");
    }
    // mesma faixa por trecho, o dobro na viagem
    expect(r2.awardOptions![0].milesTotal).toBe(r1.awardOptions![0].milesOneWay * 2);
    expect(r2.text).toMatch(/ficar 7 dias em Zurique em março \(ida e volta\)/);
    expect(r3.text).toMatch(/ficar 10 dias em Zurique em março \(ida e volta\)/);
    expect(new Set([r1.text, r2.text, r3.text]).size).toBe(3);
  });

  it("cabine pedida é respeitada: na executiva a tabela é de executiva", async () => {
    const store = openStore(":memory:");
    const p1 = parse("quero ir pra suíça em março utilizando milhas", ctx());
    const p2 = parse("e na executiva?", ctx(p1));
    const r = await buildReply(store, p2, { now, awards, cashOnDemand: null });
    expect(r.parsed.cabin).toBe("business");
    expect(r.text).toMatch(/^Em milhas \(executiva\)/);
    expect((r.awardOptions ?? []).every((o) => o.cabin === "business")).toBe(true);
    expect(r.suggestions).toContain("e na econômica?");
  });

  it("origem que já é hub internacional (GRU) não ganha o selo de hub", async () => {
    const r = await buildReply(openStore(":memory:"), parse("milhas pra zurique em março", { today: NOW, home: "GRU" }), { now, awards, cashOnDemand: null });
    expect((r.awardOptions ?? []).length).toBeGreaterThan(0);
    expect((r.awardOptions ?? []).every((o) => !o.viaHub && o.origin === "GRU")).toBe(true);
    expect(r.text).not.toMatch(/via hub/);
    expect(r.suggestions).not.toContain("e saindo de GRU?");
  });
});

describe("assistente × Travelpayouts sob demanda (dublê, zero rede)", () => {
  it("VIX → ZRH vazio: consulta GRU → ZRH e diz claramente que o preço é saindo de São Paulo (GRU), com o ponto de equilíbrio", async () => {
    const tp = fakeTravelpayouts(GRU_ZRH_MARCH);
    const [r1] = await conversation(tp.fetcher);
    expect(tp.calls.slice(0, 2)).toEqual(["VIX-ZRH-2027-03", "GRU-ZRH-2027-03"]);
    expect(r1.text).toMatch(/Em dinheiro, ainda não tenho preço real saindo de Vitória\. Como referência, saindo de São Paulo \(GRU\)/);
    expect(r1.text).toMatch(/o dia mais barato é sex, 5\/03: a partir de R\$\s?3\.100 só ida/);
    expect(r1.text).toMatch(/o trecho Vitória → São Paulo fica à parte/);
    expect(r1.text).toMatch(/só compensa abaixo de ~\d+ mil milhas por trecho \(antes das taxas do resgate\)/);
    expect(r1.cards[0]).toMatchObject({ price: expect.stringMatching(/3\.100/), href: "/busca?de=GRU&para=ZRH&ida=2027-03-05" });
    expect(r1.cards[0].subtitle).toMatch(/saindo de São Paulo \(GRU\)/);
  });

  it("ida e volta por 7 dias: junta ida e volta do hub com a duração pedida", async () => {
    const tp = fakeTravelpayouts(GRU_ZRH_MARCH);
    const [, r2, r3] = await conversation(tp.fetcher);
    // 5/03 → 12/03 = 7 dias: R$ 3.100 + R$ 2.900
    expect(r2.text).toMatch(/para ficar 7 dias em Zurique, a melhor janela é sex, 5\/03 → sex, 12\/03: R\$\s?6\.000 ida e volta/);
    expect(r2.cards[0].href).toBe("/busca?de=GRU&para=ZRH&ida=2027-03-05&volta=2027-03-12");
    // 5/03 → 15/03 = 10 dias: R$ 3.100 + R$ 2.500
    expect(r3.text).toMatch(/para ficar 10 dias em Zurique, a melhor janela é sex, 5\/03 → seg, 15\/03: R\$\s?5\.600 ida e volta/);
    expect(r2.text).toMatch(/resgatar a ida e volta só compensa abaixo de/);
    expect(r2.text).not.toBe(r3.text);
  });

  it("sem tarifa em lugar nenhum: diz que não tem, sem inventar número", async () => {
    const tp = fakeTravelpayouts([]);
    const [r1] = await conversation(tp.fetcher);
    // sem ida não há consulta de volta; nas rodadas seguintes o mesmo mês vem do cache (sem gastar cota)
    expect(tp.calls).toEqual(["VIX-ZRH-2027-03", "GRU-ZRH-2027-03"]);
    expect(r1.text).toMatch(/Em dinheiro, ainda não tenho preço real para Zurique entre seg, 1\/03 e qua, 31\/03\.$/);
    expect(r1.cards).toEqual([]);
  });

  it("erro do provedor não vira 'sem voos' nem é guardado em cache", async () => {
    let calls = 0;
    const failing: MonthFareFetcher = {
      id: "travelpayouts",
      async fetchMonthFares() {
        calls++;
        return { status: "PROVIDER_ERROR", providerId: "travelpayouts", errorCode: "UPSTREAM_5XX", retryable: true, apiCallsUsed: 1, fetchedAt: NOW.toISOString(), message: "x" };
      },
    };
    const q = { origin: "GRU", destination: "ZRH", outFrom: "2027-03-01", outTo: "2027-03-31", today: "2026-12-11" };
    expect(await onDemandCashReference(q, failing, { now: NOW })).toBeNull();
    expect(await onDemandCashReference(q, failing, { now: NOW })).toBeNull();
    expect(calls).toBe(2);
  });

  it("só consulta a Travelpayouts de verdade em PROVIDER_MODE=live com token", () => {
    expect(defaultCashOnDemand({})).toBeNull();
    expect(defaultCashOnDemand({ PROVIDER_MODE: "mock", TRAVELPAYOUTS_TOKEN: "t" })).toBeNull();
    expect(defaultCashOnDemand({ PROVIDER_MODE: "live" })).toBeNull();
    expect(defaultCashOnDemand({ PROVIDER_MODE: "live", TRAVELPAYOUTS_TOKEN: "t" })?.id).toBe("travelpayouts");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Regressões da revisão cruzada (6 P1 + 2 P2)
// ---------------------------------------------------------------------------------------------------------------

const GRU_ZRH_OUT_ONLY = [tpFare("GRU", "ZRH", "2027-03-05", 1650), tpFare("GRU", "ZRH", "2027-03-20", 1900)];
const allText = (r: AssistantReply) => [r.text, r.milesRef ?? "", ...r.cards.flatMap((c) => [c.title, c.subtitle, c.note ?? ""])].join("\n");

describe("P1 #1: coleta legada (calendário/robôs v1) bloqueada fora de PROVIDER_MODE=live", () => {
  it("legacyCollectAllowed só libera em live (mock, vazio ou inválido: nunca)", () => {
    expect(legacyCollectAllowed({})).toBe(false);
    expect(legacyCollectAllowed({ PROVIDER_MODE: "mock", TRAVELPAYOUTS_TOKEN: "t" })).toBe(false);
    expect(legacyCollectAllowed({ PROVIDER_MODE: "banana" })).toBe(false);
    expect(legacyCollectAllowed({ PROVIDER_MODE: "live" })).toBe(true);
  });

  it("mock com TRAVELPAYOUTS_TOKEN: nenhuma atualização em segundo plano (calendário, férias, voos)", async () => {
    const env = { PROVIDER_MODE: "mock", TRAVELPAYOUTS_TOKEN: "t" };
    const base = { now, awards, cashOnDemand: null, canRefresh: true, env };
    const home = { today: NOW, home: "GRU" };
    const cal = await buildReply(openStore(":memory:"), parse("passagem pra Lisboa em março", home), base);
    const fer = await buildReply(openStore(":memory:"), parse("1 semana em Lisboa em março", home), base);
    const day = await buildReply(openStore(":memory:"), parse("GRU pra Lisboa dia 10/03", home), base);
    for (const r of [cal, fer, day]) expect(r.refresh).toBeNull();
    // em live a mesma conversa volta a pedir a coleta
    const live = await buildReply(openStore(":memory:"), parse("passagem pra Lisboa em março", home), { ...base, env: { PROVIDER_MODE: "live" } });
    expect(live.refresh?.url).toMatch(/^\/api\/calendario\?de=GRU&para=LIS&meses=2027-03&atualizar=1$/);
  });
});

// Award API v2 com observações reais (memória, zero rede): Smiles confirmado em março e TAP confirmado em janeiro.
const LIVE_AWARDS: ProviderCapabilities = {
  mode: "live", awardLive: true, premiumCashLive: true, economyCashLive: true, activeAwardProvider: "economilha", activeCashProviders: ["travelpayouts"],
};

async function observedAwardsGruLis() {
  const repo = new MemoryMonitoringRepository();
  const engine = new DealScoringEngine(() => NOW);
  const [route] = await repo.ensureRoutes([{ origin: "GRU", destination: "LIS", cabin: "economy" }], NOW);
  const [claim] = await repo.claim(1, "test", NOW);
  const award = (sourceKey: string, departDate: string, program: string, miles: number): NormalizedAwardFare => ({
    kind: "award", providerId: "economilha", sourceKey, origin: "GRU", destination: "LIS", departDate, cabin: "economy",
    operatingCarriers: ["TP"], flightNumbers: ["TP88"], stops: 0, seatsAvailable: 2, availability: "confirmed", isSynthetic: false,
    observedAt: NOW.toISOString(), program, miles, taxes: { amount: 300, currency: "BRL" }, deepLink: "https://www.smiles.com.br",
  });
  const fares = [award("aw-jan", "2027-01-10", "tap", 9_000), award("aw-mar", "2027-03-10", "smiles", 30_000)];
  await repo.finish(
    claim,
    {
      snapshots: fares.map((fare) => ({ routeId: route.id, fingerprint: fare.sourceKey, fare, scoring: engine.evaluate({ fare }), expiresAt: "2027-12-31T00:00:00Z" })),
      updates: {},
      invalidate: [],
    },
    NOW,
  );
  return { capabilities: LIVE_AWARDS, repo };
}

describe("P1 #2: observação fora da janela e ida e volta montada de uma ida", () => {
  it("março: a observação de janeiro não entra; a de março entra como 'Resgate disponível' só ida", async () => {
    const source = await observedAwardsGruLis();
    const r = await buildReply(openStore(":memory:"), parse("milhas pra lisboa em março", { today: NOW, home: "GRU" }), { now, awards: source, cashOnDemand: null });
    const options = r.awardOptions ?? [];
    expect(options.some((o) => o.program === "tap" && o.evidenceLevel === "confirmed")).toBe(false);
    expect(options.some((o) => o.milesOneWay === 9_000)).toBe(false);
    const smiles = options.find((o) => o.program === "smiles");
    expect(smiles).toMatchObject({ evidenceLevel: "confirmed", legs: 1, evidenceLabel: "Resgate disponível · confirmar no site" });
    expect(smiles?.returnEstimated).toBeUndefined();
  });

  it("janeiro: a observação de janeiro volta a valer (o filtro é a janela pedida, não a data de hoje)", async () => {
    const source = await observedAwardsGruLis();
    const r = await buildReply(openStore(":memory:"), parse("milhas pra lisboa em janeiro", { today: NOW, home: "GRU" }), { now, awards: source, cashOnDemand: null });
    expect((r.awardOptions ?? []).some((o) => o.program === "tap" && o.evidenceLevel === "confirmed" && o.milesOneWay === 9_000)).toBe(true);
  });

  it("ida e volta a partir de uma ida confirmada: rebaixa o selo para estimativa de 2 trechos", async () => {
    const source = await observedAwardsGruLis();
    const r = await buildReply(openStore(":memory:"), parse("1 semana em lisboa em março com milhas", { today: NOW, home: "GRU" }), { now, awards: source, cashOnDemand: null });
    expect(r.parsed.intent).toBe("ferias");
    const smiles = (r.awardOptions ?? []).find((o) => o.program === "smiles");
    expect(smiles).toMatchObject({ legs: 2, milesTotal: 60_000, returnEstimated: true, evidenceLabel: ROUND_TRIP_FROM_OUTBOUND_LABEL });
    expect(ROUND_TRIP_FROM_OUTBOUND_LABEL).toMatch(/^Estimativa ida e volta \(baseada na ida\)/);
    expect((r.awardOptions ?? []).filter((o) => o.legs === 2).every((o) => !/Resgate disponível/.test(o.evidenceLabel))).toBe(true);
    expect(r.text).not.toMatch(/resgate disponível/i);
  });
});

const option = (over: Partial<AssistantAwardOption> = {}): AssistantAwardOption => ({
  program: "tap", programName: "TAP Miles&Go", origin: "GRU", destination: "LIS", cabin: "economy",
  milesOneWay: 20_000, milesRangeOneWay: { min: 20_000, max: 60_000 }, milesTotal: 20_000, milesRangeTotal: { min: 20_000, max: 60_000 },
  legs: 1, tripLabel: "só ida", taxesBrl: null, evidenceLevel: "chart_estimate", evidenceLabel: "Tabela oficial · sem assento garantido",
  transferBanks: [], deepLink: "https://www.flytap.com", ...over,
});

describe("P1 #3: ponto de equilíbrio com faixa e com origem", () => {
  // R$ 2.000 ÷ R$ 42 o milheiro (TAP) = teto de ~47.619 milhas por trecho
  const cash = { brl: 2_000, cabin: "economy", roundTrip: false, origin: "GRU" };

  it("faixa cortando o teto (min ≤ teto < max): só 'parte da faixa fica abaixo do ponto de equilíbrio'", () => {
    const s = awardBreakEvenSentence(option(), cash)!;
    expect(s).toMatch(/parte da faixa fica abaixo do ponto de equilíbrio/);
    expect(s).not.toMatch(/a faixa fica abaixo disso|tende a valer usar milhas/);
  });

  it("faixa inteira abaixo do teto (max ≤ teto): pode dizer que fica abaixo", () => {
    const s = awardBreakEvenSentence(option({ milesRangeOneWay: { min: 20_000, max: 40_000 } }), cash)!;
    expect(s).toMatch(/a faixa fica abaixo disso: tende a valer usar milhas/);
  });

  it("faixa inteira acima do teto: tende a valer dinheiro", () => {
    const s = awardBreakEvenSentence(option({ milesOneWay: 50_000, milesRangeOneWay: { min: 50_000, max: 60_000 } }), cash)!;
    expect(s).toMatch(/a faixa passa disso: tende a valer pagar em dinheiro/);
  });

  it("nunca compara milhas de uma origem com dinheiro de outra (REC × GRU)", () => {
    expect(awardBreakEvenSentence(option({ origin: "REC" }), cash)).toBeNull();
    const ref = milesRefForRoute("GRU", "LIS", null, null, 1)!;
    expect(ref.fromOrigin).toBe(true);
    expect(breakEvenSentence(ref, { ...cash, origin: "REC" })).toBeNull();
    expect(breakEvenSentence(ref, { brl: 2_000, cabin: "economy", roundTrip: false })).toBeNull();
    expect(breakEvenSentence(ref, cash)).toMatch(/só compensa abaixo de/);
    // a faixa da TAP vale de vários gateways (REC incluso), mas a referência pedida saiu de REC: dinheiro de GRU não serve
    const recRef = milesRefForRoute("REC", "LIS", null, null, 1)!;
    expect(recRef.fromOrigin).toBe(true);
    expect(breakEvenSentence(recRef, cash)).toBeNull();
    expect(breakEvenSentence(recRef, { ...cash, origin: "REC" })).toMatch(/só compensa abaixo de/);
  });
});

describe("P1 #4: fallback só com a ida não perde a duração nem o teto", () => {
  it("7 × 10 dias: diz a duração pedida e que o valor é só do trecho de ida", async () => {
    const tp = fakeTravelpayouts(GRU_ZRH_OUT_ONLY);
    const [, r2, r3] = await conversation(tp.fetcher);
    expect(r2.text).toMatch(/não achei volta que feche os 7 dias em Zurique; só a ida: .*R\$\s?1\.650 \(valor só do trecho de ida, sem a volta dos 7 dias\)/);
    expect(r3.text).toMatch(/não achei volta que feche os 10 dias em Zurique; só a ida: .*R\$\s?1\.650 \(valor só do trecho de ida, sem a volta dos 10 dias\)/);
    expect(r2.text).not.toBe(r3.text);
    expect(r2.cards[0].subtitle).toMatch(/só o trecho de ida \(pedido: 7 dias\)/);
    expect(r3.cards[0].subtitle).toMatch(/só o trecho de ida \(pedido: 10 dias\)/);
  });

  it("teto pedido e passado: avisa que fica acima do teto", async () => {
    const tp = fakeTravelpayouts(GRU_ZRH_OUT_ONLY);
    const p = parse("quero ir pra suíça em março até R$ 1.000 utilizando milhas", ctx());
    expect(p.maxPrice).toBe(1_000);
    const r = await buildReply(openStore(":memory:"), p, { now, awards, cashOnDemand: tp.fetcher });
    expect(r.text).toMatch(/R\$\s?1\.650 só ida/);
    expect(r.text).toMatch(/fica acima do teto de R\$\s?1\.000 que você pediu/);
    // dentro do teto não há aviso
    clearOnDemandCashCache();
    const ok = await buildReply(openStore(":memory:"), parse("quero ir pra suíça em março até R$ 2.000 utilizando milhas", ctx()), { now, awards, cashOnDemand: fakeTravelpayouts(GRU_ZRH_OUT_ONLY).fetcher });
    expect(ok.text).not.toMatch(/acima do teto/);
  });
});

describe("P1 #5: país qualificando a cidade não vira origem", () => {
  it("'para Nice na França em março' mantém a origem salva (VIX) e vai para Nice", () => {
    const p = parse("para Nice na França em março", ctx());
    expect(p.origin?.code).toBe("VIX");
    expect(p.destination?.code).toBe("NCE");
    expect(p.assumed.join(" ")).not.toMatch(/França pelo aeroporto/);
  });

  it("'Lisboa em Portugal' e 'Nice França' também só qualificam a cidade", () => {
    expect(parse("pra Lisboa em Portugal em março", ctx())).toMatchObject({ origin: { code: "VIX" }, destination: { code: "LIS" } });
    expect(parse("pra Nice França em março", ctx())).toMatchObject({ origin: { code: "VIX" }, destination: { code: "NCE" } });
  });

  it("país sozinho continua valendo como destino (pelo aeroporto principal, avisado)", () => {
    const p = parse("quero ir pra França em março", ctx());
    expect(p.origin?.code).toBe("VIX");
    expect(p.destination?.code).toBe("PAR");
    expect(p.assumed).toContain("França pelo aeroporto de Paris (PAR)");
  });
});

describe("P1 #6: programa citado sem cabine pedida não troca a cabine padrão", () => {
  it("'Milhas Aeroplan pra Zurique em março': abertura e lista na econômica, nunca Executiva 75k–100k", async () => {
    const r = await buildReply(openStore(":memory:"), parse("Milhas Aeroplan pra Zurique em março", ctx()), { now, awards, cashOnDemand: null });
    expect(r.parsed.program).toBe("aeroplan");
    expect(r.parsed.cabin).toBeNull();
    expect(allText(r)).not.toMatch(/executiva|75\.000 a 100\.000/i);
    expect(r.text).toMatch(/^Em milhas \(econômica\)/);
    expect((r.awardOptions ?? []).length).toBeGreaterThan(0);
    expect((r.awardOptions ?? []).every((o) => o.cabin === "economy")).toBe(true);
    expect(milesRefForRoute("VIX", "ZRH", null, "aeroplan", 1)?.spot.cabin ?? "economy").toBe("economy");
  });
});

describe("P2 #7: cache sob demanda com teto/expiração e erro sem fallback para GRU", () => {
  const noResults: MonthFareFetcher = {
    id: "travelpayouts",
    async fetchMonthFares() {
      return { status: "NO_RESULTS", providerId: "travelpayouts", fetchedAt: NOW.toISOString(), apiCallsUsed: 1, fares: [], complete: true };
    },
  };
  const monthAt = (i: number) => { const d = new Date(Date.UTC(2027, i, 1)); return d.toISOString().slice(0, 10); };

  it(`nunca passa de ${MONTH_CACHE_MAX_ENTRIES} entradas e tira o que venceu (10 min)`, async () => {
    for (let i = 0; i < MONTH_CACHE_MAX_ENTRIES + 40; i++) {
      const day = monthAt(i);
      await onDemandCashReference({ origin: "GRU", destination: "ZRH", outFrom: day, outTo: day, today: "2026-12-11" }, noResults, { now: NOW });
    }
    expect(onDemandCashCacheSize()).toBe(MONTH_CACHE_MAX_ENTRIES);
    const later = new Date(NOW.getTime() + 11 * 60_000);
    await onDemandCashReference({ origin: "GRU", destination: "LIS", outFrom: "2027-03-01", outTo: "2027-03-01", today: "2026-12-11" }, noResults, { now: later });
    expect(onDemandCashCacheSize()).toBe(1);
  });

  it("PROVIDER_ERROR na origem: não consulta GRU em cima da falha", async () => {
    const calls: string[] = [];
    const failing: MonthFareFetcher = {
      id: "travelpayouts",
      async fetchMonthFares(origin, destination, month) {
        calls.push(`${origin}-${destination}-${month}`);
        return { status: "PROVIDER_ERROR", providerId: "travelpayouts", errorCode: "UPSTREAM_5XX", retryable: true, apiCallsUsed: 1, fetchedAt: NOW.toISOString(), message: "x" };
      },
    };
    const q = { origin: "VIX", destination: "ZRH", outFrom: "2027-03-01", outTo: "2027-03-31", today: "2026-12-11" };
    expect(await onDemandCashReference(q, failing, { now: NOW })).toBeNull();
    expect(calls).toEqual(["VIX-ZRH-2027-03"]);
  });

  it("timeout na origem: também não consulta GRU", async () => {
    const calls: string[] = [];
    const hanging: MonthFareFetcher = {
      id: "travelpayouts",
      fetchMonthFares(origin, destination, month) {
        calls.push(`${origin}-${destination}-${month}`);
        return new Promise(() => undefined);
      },
    };
    const q = { origin: "VIX", destination: "ZRH", outFrom: "2027-03-01", outTo: "2027-03-31", today: "2026-12-11" };
    expect(await onDemandCashReference(q, hanging, { now: NOW, timeoutMs: 5 })).toBeNull();
    expect(calls).toEqual(["VIX-ZRH-2027-03"]);
  });

  it("NO_RESULTS válido na origem: aí sim cai para GRU", async () => {
    const tp = fakeTravelpayouts(GRU_ZRH_MARCH);
    const ref = await onDemandCashReference({ origin: "VIX", destination: "ZRH", outFrom: "2027-03-01", outTo: "2027-03-31", today: "2026-12-11" }, tp.fetcher, { now: NOW });
    expect(tp.calls).toEqual(["VIX-ZRH-2027-03", "GRU-ZRH-2027-03"]);
    expect(ref?.viaHub).toBe("GRU");
  });
});

describe("P2 #8: marcador de hub na lista 'Milhas por programa'", () => {
  it("todas do mesmo hub: só no cabeçalho", () => {
    expect(awardHubPlacement([{ viaHub: "GRU" }, { viaHub: "GRU" }])).toEqual({ headerHub: "GRU", perRow: false });
  });
  it("origens mistas (própria origem + hub): por linha, nunca no cabeçalho", () => {
    expect(awardHubPlacement([{}, { viaHub: "GRU" }])).toEqual({ headerHub: null, perRow: true });
  });
  it("tudo da própria origem: nem cabeçalho nem linha", () => {
    expect(awardHubPlacement([{}, {}])).toEqual({ headerHub: null, perRow: false });
  });
});
