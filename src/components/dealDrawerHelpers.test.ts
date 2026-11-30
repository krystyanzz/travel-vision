import { describe, expect, it } from "vitest";
import { parsedAlertDraftSchema, type FareItem } from "@/core/contracts";
import type { SweetSpot } from "@/core/miles/sweetSpots";
import {
  alertSaveErrorMessage,
  buildBreakEvenView,
  buildExploreAlertDraft,
  defaultDrawerPointCost,
  describeAlertDraft,
  findRouteReference,
  telegramLinkErrorMessage,
  toLocalCivilDate,
  type AlertPreview,
} from "./dealDrawerHelpers";

// Data fixa: nada aqui depende do relógio real.
const TODAY = "2026-11-27";
// Intl separa "R$" do número com espaço não separável.
const plain = (text: string | null | undefined) => (text ?? "").replace(/ /g, " ");

function spot(overrides: Partial<SweetSpot> & Pick<SweetSpot, "id" | "cabin">): SweetSpot {
  return {
    kind: "reference_table",
    corridor: { origins: ["GRU"], destinations: ["LIS"], region: "europa", label: "São Paulo → Lisboa" },
    programId: "tap",
    programName: "TAP Miles&Go",
    operatingAirlines: ["TP"],
    typicalMilesFrom: 22_000,
    typicalMilesTo: 60_000,
    estimatedTaxesBrl: 900,
    pricing: "fixed_chart",
    transferPartnersBr: [],
    highlight: "",
    officialSourceUrl: "https://example.com/tabela-oficial",
    lastReviewed: "2026-11",
    ...overrides,
  };
}

const ECONOMY_REF = spot({ id: "gru-lis-economy", cabin: "economy" });
const BUSINESS_REF = spot({
  id: "gru-lis-business",
  cabin: "business",
  typicalMilesFrom: 70_000,
  typicalMilesTo: 140_000,
  estimatedTaxesBrl: 1_100,
});
// Executiva primeiro para provar que a mesma cabine é preferida mesmo fora de ordem.
const CATALOG: readonly SweetSpot[] = [BUSINESS_REF, ECONOMY_REF];

function cashFare(overrides: Partial<FareItem> = {}, pricing: Partial<FareItem["pricing"]> = {}): FareItem {
  return {
    kind: "cash",
    origin: "GRU",
    destination: "LIS",
    departDate: "2026-12-10",
    cabin: "economy",
    stops: 0,
    warnings: [],
    pricing: { cashBrl: 1890, ...pricing },
    ...overrides,
  } as unknown as FareItem;
}

function awardFare(overrides: Partial<FareItem> = {}): FareItem {
  return cashFare({
    kind: "award",
    program: "smiles",
    programName: "Smiles",
    stops: 1,
    pricing: { miles: 42_500, taxesBrl: 480, cashReferenceBrl: 3200 },
    ...overrides,
  });
}

function row(preview: AlertPreview, label: string) {
  const found = preview.rows.find(entry => entry.label === label);
  if (!found) throw new Error(`linha "${label}" ausente no resumo`);
  return { value: plain(found.value), hint: plain(found.hint) };
}

describe("faixa de referência da rota", () => {
  it("prefere a mesma cabine da tarifa", () => {
    expect(findRouteReference(cashFare(), CATALOG)).toEqual({ spot: ECONOMY_REF, sameCabin: true });
  });

  it("sem a mesma cabine, usa outra e marca que a cabine é diferente", () => {
    expect(findRouteReference(cashFare({ cabin: "first" }), CATALOG)).toEqual({ spot: BUSINESS_REF, sameCabin: false });
  });

  it("rota fora do catálogo ou ida e volta (faixa é só de ida) não tem referência", () => {
    expect(findRouteReference(cashFare({ origin: "VIX" }), CATALOG)).toBeNull();
    expect(findRouteReference(cashFare({ returnDate: "2026-12-20" }), CATALOG)).toBeNull();
  });

  it("usa o catálogo oficial por padrão", () => {
    expect(findRouteReference(cashFare())?.spot.cabin).toBe("economy");
  });
});

describe("ponto de equilíbrio de tarifa em dinheiro", () => {
  it("sem referência: teto sem taxas e hipótese de taxa zero explícita", () => {
    const view = buildBreakEvenView(cashFare({ origin: "VIX" }), 25, CATALOG);
    expect(view.kind).toBe("ceiling");
    expect(view.ceilingMiles).toBe(75_600);
    expect(view.cashBrl).toBe(1890);
    expect(view.taxesBrl).toBe(0);
    expect(plain(view.headline)).toBe("75.600 milhas");
    expect(plain(view.sentence)).toBe(
      "Com milheiro a R$ 25, esta tarifa de R$ 1.890 vale em milhas se o resgate sair por menos de 75.600 milhas + taxas.",
    );
    expect(plain(view.taxNote)).toBe(
      "Sem estimativa de taxas para esta rota, a conta considera taxa zero: cada R$ 100 de taxas no resgate reduz esse limite em 4.000 milhas.",
    );
    expect(view.reference).toBeNull();
  });

  it("com referência da mesma cabine: usa as taxas estimadas e diz a hipótese", () => {
    const view = buildBreakEvenView(cashFare(), 25, CATALOG);
    expect(view.kind).toBe("ceiling");
    expect(view.ceilingMiles).toBe(39_600);
    expect(view.taxesBrl).toBe(900);
    expect(plain(view.sentence)).toBe(
      "Com milheiro a R$ 25, esta tarifa de R$ 1.890 vale em milhas se o resgate sair por menos de 39.600 milhas + taxas, considerando ~R$ 900 de taxas estimadas.",
    );
    expect(plain(view.taxNote)).toBe("Se as taxas reais forem outras, cada R$ 100 de diferença muda esse limite em 4.000 milhas.");
    expect(view.reference).not.toBeNull();
    expect(view.reference?.sameCabin).toBe(true);
    expect(plain(view.reference?.title)).toBe("Faixa típica nesta rota");
    expect(plain(view.reference?.range)).toBe(
      "TAP Miles&Go · Econômica: 22.000 a 60.000 milhas + ~R$ 900 de taxas (só ida, por pessoa).",
    );
    expect(plain(view.reference?.caveat)).toBe("Estimativa de tabela revisada em nov. de 2026. Não garante assento.");
    expect(view.reference?.sourceUrl).toBe("https://example.com/tabela-oficial");
    expect(plain(view.reference?.fit)).toBe("Só a parte mais baixa da faixa típica fica abaixo desse limite.");
  });

  it("compara o teto com a faixa típica sem prometer assento", () => {
    // R$ 15: (1890 − 900) × 1000 ÷ 15 = 66.000 > 60.000 → a faixa inteira fica abaixo.
    expect(plain(buildBreakEvenView(cashFare(), 15, CATALOG).reference?.fit)).toBe(
      "Toda a faixa típica fica abaixo desse limite: um resgate nessa faixa compensaria.",
    );
    // R$ 60: (1890 − 900) × 1000 ÷ 60 = 16.500 < 22.000 → nem o piso compensa.
    expect(plain(buildBreakEvenView(cashFare(), 60, CATALOG).reference?.fit)).toBe(
      "Nem o piso da faixa típica fica abaixo desse limite: com esse milheiro, pagar em dinheiro tende a sair melhor.",
    );
  });

  it("referência de outra cabine: não mistura taxas da outra cabine na conta e não compara a faixa", () => {
    const view = buildBreakEvenView(cashFare({ cabin: "first" }), 25, CATALOG);
    expect(view.kind).toBe("ceiling");
    expect(view.taxesBrl).toBe(0);
    expect(view.ceilingMiles).toBe(75_600);
    expect(plain(view.sentence)).toBe(
      "Com milheiro a R$ 25, esta tarifa de R$ 1.890 vale em milhas se o resgate sair por menos de 75.600 milhas + taxas.",
    );
    expect(plain(view.taxNote)).toBe(
      "Sem estimativa de taxas para a cabine Primeira nesta rota, a conta considera taxa zero: cada R$ 100 de taxas no resgate reduz esse limite em 4.000 milhas.",
    );
    expect(view.reference?.sameCabin).toBe(false);
    expect(plain(view.reference?.title)).toBe("Faixa típica da cabine Executiva nesta rota");
    expect(plain(view.reference?.range)).toBe(
      "TAP Miles&Go · Executiva: 70.000 a 140.000 milhas + ~R$ 1.100 de taxas (só ida, por pessoa).",
    );
    expect(plain(view.reference?.caveat)).toBe(
      "Outra cabine: não compare direto com esta tarifa. Estimativa de tabela revisada em nov. de 2026. Não garante assento.",
    );
    expect(view.reference?.fit).toBeNull();
  });

  it("milheiro a R$ 0: qualquer resgate compensa, com e sem referência", () => {
    const withoutRef = buildBreakEvenView(cashFare({ origin: "VIX" }), 0, CATALOG);
    expect(withoutRef.kind).toBe("always");
    expect(withoutRef.ceilingMiles).toBeNull();
    expect(plain(withoutRef.headline)).toBe("Qualquer resgate");
    expect(plain(withoutRef.sentence)).toBe(
      "Com milheiro a R$ 0 (milhas sem custo para você), qualquer resgate compensa esta tarifa de R$ 1.890, desde que as taxas fiquem abaixo de R$ 1.890.",
    );
    expect(withoutRef.taxNote).toBeNull();

    const withRef = buildBreakEvenView(cashFare(), 0, CATALOG);
    expect(withRef.kind).toBe("always");
    expect(plain(withRef.sentence)).toBe(
      "Com milheiro a R$ 0 (milhas sem custo para você), qualquer resgate compensa esta tarifa de R$ 1.890, considerando ~R$ 900 de taxas estimadas.",
    );
    expect(withRef.reference?.fit).toBeNull();
  });

  it("taxas estimadas iguais ou acima da tarifa: milhas nunca compensam", () => {
    const view = buildBreakEvenView(cashFare({}, { cashBrl: 900 }), 25, CATALOG);
    expect(view.kind).toBe("never");
    expect(view.ceilingMiles).toBeNull();
    expect(view.cashBrl).toBe(900);
    expect(plain(view.headline)).toBe("Não compensa em milhas");
    expect(plain(view.sentence)).toBe(
      "Esta tarifa de R$ 900 não passa das taxas estimadas de um resgate nesta rota (~R$ 900): em milhas não compensa, seja qual for o milheiro.",
    );

    // Referência de outra cabine nunca força "never" com taxas de cabine diferente
    const otherCabin = buildBreakEvenView(cashFare({ cabin: "first" }, { cashBrl: 1000 }), 25, CATALOG);
    expect(otherCabin.kind).toBe("ceiling");
    expect(otherCabin.taxesBrl).toBe(0);
    expect(otherCabin.ceilingMiles).toBe(40_000);
  });

  it("milheiro com centavos aparece com centavos", () => {
    const view = buildBreakEvenView(cashFare({ origin: "VIX" }), 17.5, CATALOG);
    expect(view.ceilingMiles).toBe(108_000);
    expect(plain(view.sentence)).toContain("Com milheiro a R$ 17,50, esta tarifa de R$ 1.890");
    expect(plain(view.taxNote)).toContain("5.714 milhas");
  });

  it("sem preço em reais confirmado não inventa número", () => {
    for (const fare of [
      cashFare({}, { cashBrl: null }),
      cashFare({}, { cashBrl: 0 }),
      cashFare({ warnings: ["MISSING_OR_STALE_FX_RATE"] }),
    ]) {
      const view = buildBreakEvenView(fare, 25, CATALOG);
      expect(view.kind).toBe("unavailable");
      expect(view.headline).toBeNull();
      expect(view.ceilingMiles).toBeNull();
      expect(view.cashBrl).toBeNull();
      expect(plain(view.sentence)).toBe(
        "Sem preço confirmado em reais para esta tarifa, ainda não dá para calcular o ponto de equilíbrio.",
      );
    }
  });
});

describe("rascunho do alerta", () => {
  const cashSource = { item: cashFare(), verdict: "CASH" as const, dealScore: 80, pointCostBrl: 25 };

  it("período inclusivo: da data da oferta até 14 dias depois, e o payload é válido", () => {
    const draft = buildExploreAlertDraft(cashSource, TODAY);
    expect(draft).toEqual({
      name: "GRU → LIS (Econômica)",
      originIatas: ["GRU"],
      destinationIatas: ["LIS"],
      departFrom: "2026-12-10",
      departTo: "2026-12-24",
      cabins: ["economy"],
      mode: "cash",
      programs: [],
      maxCashBrl: 1890,
      maxMiles: null,
      minCpmBrl: null,
      userCpmCostBrl: null,
      minDealScore: 75,
      verdictFilter: ["CASH"],
      directOnly: true,
      minSeats: 1,
      cooldownSeconds: 86_400,
      isActive: true,
    });
    expect(parsedAlertDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("resgate em milhas leva programa, teto em milhas e o milheiro escolhido", () => {
    const draft = buildExploreAlertDraft({ item: awardFare(), verdict: "MILES", dealScore: 99, pointCostBrl: 22 }, TODAY);
    expect(draft).toMatchObject({
      name: "GRU → LIS (Econômica · Smiles)",
      mode: "award",
      programs: ["smiles"],
      maxCashBrl: null,
      maxMiles: 42_500,
      userCpmCostBrl: 22,
      minDealScore: 90,
      verdictFilter: ["MILES"],
      directOnly: false,
    });
    expect(parsedAlertDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("veredito AGUARDAR não filtra; nota baixa fica no piso de 70", () => {
    const draft = buildExploreAlertDraft({ ...cashSource, verdict: "HOLD", dealScore: 40 }, TODAY);
    expect(draft?.verdictFilter).toEqual([]);
    expect(draft?.minDealScore).toBe(70);
  });

  it("oferta com data já passada: começa hoje; janela toda no passado não vira alerta", () => {
    const stale = buildExploreAlertDraft({ ...cashSource, item: cashFare({ departDate: "2026-11-20" }) }, TODAY);
    expect(stale).toMatchObject({ departFrom: "2026-11-27", departTo: "2026-12-04" });
    expect(buildExploreAlertDraft({ ...cashSource, item: cashFare({ departDate: "2026-11-01" }) }, TODAY)).toBeNull();
  });
});

describe("resumo do alerta antes de salvar", () => {
  const draft = buildExploreAlertDraft({ item: cashFare(), verdict: "CASH", dealScore: 80, pointCostBrl: 25 }, TODAY);
  if (!draft) throw new Error("rascunho esperado");
  const context = { currentDealScore: 80, offerDepartDate: "2026-12-10" };

  it("mostra rota, período inclusivo, cabine e todas as restrições do rascunho", () => {
    const preview = describeAlertDraft(draft, context);
    expect(preview.rows.map(entry => entry.label)).toEqual([
      "Rota",
      "Datas de embarque",
      "Cabine",
      "Tipo de tarifa",
      "Preço máximo",
      "Deal Score mínimo",
      "Veredito",
      "Escalas",
      "Intervalo de envio",
    ]);
    expect(row(preview, "Rota").value).toBe("GRU → LIS");
    expect(row(preview, "Datas de embarque")).toEqual({
      value: "10 de dez. a 24 de dez. de 2026",
      hint: "15 dias, incluindo o primeiro e o último.",
    });
    expect(row(preview, "Cabine").value).toBe("Econômica");
    expect(row(preview, "Tipo de tarifa").value).toBe("Em dinheiro");
    expect(row(preview, "Preço máximo")).toEqual({ value: "Até R$ 1.890", hint: "Avisa quando o preço for igual ou menor." });
    expect(row(preview, "Deal Score mínimo")).toEqual({ value: "75 de 100", hint: "Esta oferta tem 80." });
    expect(row(preview, "Veredito").value).toBe("Só VALE DINHEIRO");
    expect(row(preview, "Escalas").value).toBe("Só voos diretos");
    expect(row(preview, "Intervalo de envio")).toEqual({
      value: "24 h entre avisos da mesma data",
      hint: "Antes disso, só avisa de novo se o preço cair 10% ou o Deal Score subir 10 pontos.",
    });
    expect(preview.warnings).toEqual([]);
  });

  it("cada linha sai do próprio payload: mudar o rascunho muda o resumo", () => {
    const preview = describeAlertDraft(
      { ...draft, directOnly: false, verdictFilter: [], departFrom: "2026-12-28", departTo: "2027-01-11", cooldownSeconds: 3600 },
      context,
    );
    expect(row(preview, "Escalas").value).toBe("Diretos ou com conexão");
    expect(row(preview, "Veredito").value).toBe("Qualquer veredito");
    expect(row(preview, "Datas de embarque").value).toBe("28 de dez. de 2026 a 11 de jan. de 2027");
    expect(row(preview, "Intervalo de envio").value).toBe("1 h entre avisos da mesma data");
  });

  it("resgate em milhas mostra programa, teto em milhas e o milheiro usado", () => {
    const awardDraft = buildExploreAlertDraft({ item: awardFare(), verdict: "MILES", dealScore: 82, pointCostBrl: 17.5 }, TODAY);
    if (!awardDraft) throw new Error("rascunho esperado");
    const preview = describeAlertDraft(awardDraft, { ...context, programName: "Smiles", currentDealScore: 82 });
    expect(row(preview, "Tipo de tarifa").value).toBe("Em milhas · Smiles");
    expect(row(preview, "Preço máximo").value).toBe("Até 42.500 milhas");
    expect(row(preview, "Seu milheiro")).toEqual({
      value: "R$ 17,50 por 1.000 milhas",
      hint: "Usado para recalcular o veredito de cada resgate.",
    });
    expect(row(preview, "Veredito").value).toBe("Só VALE MILHAS");
    expect(row(preview, "Escalas").value).toBe("Diretos ou com conexão");
  });

  it("avisa quando nem uma oferta igual a esta dispararia o alerta", () => {
    const lowScore = buildExploreAlertDraft({ item: cashFare(), verdict: "CASH", dealScore: 60, pointCostBrl: 25 }, TODAY);
    if (!lowScore) throw new Error("rascunho esperado");
    expect(describeAlertDraft(lowScore, { ...context, currentDealScore: 60 }).warnings).toEqual([
      "Atenção: uma oferta igual a esta não dispararia aviso, porque o Deal Score dela (60) fica abaixo do mínimo (70).",
    ]);
  });

  it("avisa quando a data da oferta já passou e o alerta começa hoje", () => {
    const stale = buildExploreAlertDraft(
      { item: cashFare({ departDate: "2026-11-20" }), verdict: "CASH", dealScore: 80, pointCostBrl: 25 },
      TODAY,
    );
    if (!stale) throw new Error("rascunho esperado");
    const preview = describeAlertDraft(stale, { ...context, offerDepartDate: "2026-11-20" });
    expect(row(preview, "Datas de embarque")).toEqual({
      value: "27 de nov. a 4 de dez. de 2026",
      hint: "8 dias, incluindo o primeiro e o último.",
    });
    expect(preview.warnings).toEqual(["Atenção: a data desta oferta já passou, então o alerta vale a partir de hoje."]);
  });
});

describe("mensagens depois de confirmar", () => {
  const leaked = "Configure SESSION_SECRET no servidor para criar alertas autenticados.";

  it("falha ao salvar nunca diz que a regra foi criada nem repassa detalhe técnico", () => {
    for (const status of [0, 400, 401, 403, 404, 429, 500, 503]) {
      const text = alertSaveErrorMessage({ status, message: leaked });
      expect(text).not.toMatch(/Regra salva|criad[oa]|sucesso/i);
      expect(text).not.toMatch(/SESSION_SECRET|servidor/i);
    }
  });

  it("explica cada falha com um próximo passo", () => {
    expect(alertSaveErrorMessage({ status: 0 })).toBe(
      "A conexão caiu antes da confirmação, então não dá para saber se a regra foi salva. Se tentar de novo e ela aparecer repetida em /alertas no Telegram, exclua a cópia.",
    );
    expect(alertSaveErrorMessage({ status: 401 })).toBe(
      "A regra não foi salva. Tente de novo em instantes ou conecte o Telegram pelo botão do topo.",
    );
    expect(alertSaveErrorMessage({ status: 400, message: "Você pode manter até 10 alertas ativos." })).toBe(
      "A regra não foi salva: você chegou ao limite de alertas ativos. Pause ou exclua um com /alertas no Telegram e tente de novo.",
    );
    expect(alertSaveErrorMessage({ status: 400, message: "Confira a rota, as datas e os limites do alerta." })).toBe(
      "A regra não foi salva. Confira o resumo e tente de novo.",
    );
    expect(alertSaveErrorMessage({ status: 429 })).toBe(
      "A regra não foi salva: foram muitas tentativas seguidas. Aguarde um minuto e tente de novo.",
    );
    expect(alertSaveErrorMessage({ status: 503 })).toBe(
      "A regra não foi salva: os alertas estão fora do ar agora. Tente de novo em alguns minutos.",
    );
  });

  it("falha do link do Telegram mantém a regra e pede só o link de novo", () => {
    const text = telegramLinkErrorMessage({
      status: 503,
      message: "Configure TELEGRAM_BOT_TOKEN e TELEGRAM_BOT_USERNAME no servidor.",
    });
    expect(text).toBe(
      "Não deu para gerar o link do Telegram agora. A regra continua salva: gere só o link de novo, sem criar outra regra.",
    );
    expect(telegramLinkErrorMessage({ status: 0, message: "Erro de rede." })).toBe(
      "Sem conexão para gerar o link do Telegram. A regra continua salva: quando a conexão voltar, gere só o link de novo, sem criar outra regra.",
    );
  });

  it("data local de hoje no formato civil", () => {
    expect(toLocalCivilDate(new Date(2026, 10, 27, 12, 0, 0))).toBe(TODAY);
    expect(toLocalCivilDate(new Date(2026, 0, 5, 23, 59, 0))).toBe("2026-01-05");
  });
});

describe("milheiro inicial do detalhe da oferta", () => {
  it("tarifa em dinheiro com faixa da mesma cabine usa o milheiro de referência do programa, como a busca e o assistente", () => {
    // TAP: benchmark R$ 42 (src/core/cpm/benchmarks.ts) — o mesmo número que aparece na busca e no chat
    expect(defaultDrawerPointCost(cashFare(), CATALOG)).toBe(42);
  });

  it("sem faixa da mesma cabine mantém o padrão anterior", () => {
    expect(defaultDrawerPointCost(cashFare({ cabin: "premium_economy", cpm: { referenceCostBrl: null } } as unknown as Partial<FareItem>), [BUSINESS_REF])).toBe(25);
  });
});
