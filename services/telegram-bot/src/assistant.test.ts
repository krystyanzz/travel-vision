import { describe, expect, it, vi } from "vitest";
import { answerQuestion, buildSystemPrompt, classifyMessageIntent, type ExploreLookup } from "./assistant";

const now = new Date("2026-12-09T14:00:00Z");

const liveCashOnly = {
  mode: "live" as const,
  awardLive: false,
  premiumCashLive: true,
  economyCashLive: true,
  activeAwardProvider: null,
  activeCashProviders: ["travelpayouts", "google_flights_serpapi"],
};

describe("classifyMessageIntent", () => {
  it("identifica perguntas abertas e saudações como question", () => {
    expect(classifyMessageIntent("qual melhor mês pra ir pra Roma?")).toBe("question");
    expect(classifyMessageIntent("vale transferir Livelo hoje?")).toBe("question");
    expect(classifyMessageIntent("quanto custa ir de GRU pra Lisboa em março")).toBe("question");
    expect(classifyMessageIntent("Livelo transfere pra TAP")).toBe("question");
    expect(classifyMessageIntent("oi")).toBe("question");
    expect(classifyMessageIntent("como funciona o ponto de equilíbrio")).toBe("question");
  });

  it("identifica pedidos de alerta explícitos e comandos de rota como alert", () => {
    expect(classifyMessageIntent("Me avise de GRU para LIS em março até R$ 3.000")).toBe("alert");
    expect(classifyMessageIntent("vigiar GRU para FCO em outubro?")).toBe("alert");
    expect(classifyMessageIntent("de GRU para LIS em março de 2027")).toBe("alert");
    expect(classifyMessageIntent("GRU pra Europa em executiva até 90k milhas")).toBe("alert");
    expect(classifyMessageIntent("GRU para LIS")).toBe("alert");
  });
});

describe("answerQuestion", () => {
  it("bloqueia envio de dados sensíveis/LGPD para a LLM", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const result = await answerQuestion({
      text: "meu cpf 123.456.789-00 vale transferir Livelo?",
      now,
      env: { PROVIDER_MODE: "live", LLM_PROVIDER: "gemini", LLM_API_KEY: "test-key" },
      fetcher,
    });
    expect(result.source).toBe("guard");
    expect(result.text).toContain("LGPD");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("chama o Gemini com contexto real de ofertas em cache e histórico de conversa", async () => {
    const explore: ExploreLookup = vi.fn(async (): ReturnType<ExploreLookup> => ({
      items: [
        {
          id: 1,
          kind: "cash",
          providerId: "travelpayouts",
          origin: "GRU",
          destination: "FCO",
          departDate: "2027-04-12",
          cabin: "economy",
          operatingCarriers: ["AZ"],
          flightNumbers: ["AZ678"],
          stops: 0,
          durationMin: 680,
          availability: "cached",
          isSynthetic: false,
          deepLink: "https://travel-vision.vercel.app/busca",
          observedAt: "2026-12-09T12:00:00Z",
          priceHistory: [],
          pricing: {
            cashBrl: 3890,
            cashOriginal: { amount: 3890, currency: "BRL" },
            fxRateUsed: null,
            fxQuotedAt: null,
          },
          cpm: {
            achievedBrl: null,
            referenceCostBrl: null,
            awardEffectiveCostBrl: null,
            savingsBrl: null,
            savingsPct: null,
            verdict: "HOLD",
            verdictLabelPtBr: "AGUARDAR",
            reason: "CASH_HISTORY",
          },
          dealScore: {
            total: 72,
            label: "Bom Negócio",
            breakdown: { cpm: 0, historical: 40, quality: 25, availability: 7, penalties: 0 },
          },
          warnings: [],
        },
      ],
      cache: { status: "fresh", providerStatus: "OK", isSynthetic: false },
    }));

    const [base] = (await explore("GRU")).items;
    const lookup: ExploreLookup = vi.fn(async (): ReturnType<ExploreLookup> => ({
      items: [base, { ...base, cabin: "business", departDate: "2027-03-01", stops: undefined }],
      cache: { status: "fresh", providerStatus: "OK", isSynthetic: false },
    }));
    const fallback = await answerQuestion({ text: "Quanto custa de GRU para FCO em março de 2027 em executiva?", now, explore: lookup, env: {} });
    expect(lookup).toHaveBeenCalledWith("GRU", expect.objectContaining({ destinations: ["FCO"], cabin: "business",
      departFrom: "2027-03-01", departTo: "2027-03-31" }));
    expect(fallback.text).toContain("2027-03-01");
    expect(fallback.text).not.toMatch(/direto|2027-04-12/);
    expect(fallback.text).toContain("Taxas estimadas de R$ 280");
    expect(fallback.text).toContain("144.400");

    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "### Melhor época para Roma\n\n**Abril a maio** e **setembro a outubro** costumam ter melhor equilíbrio entre clima e preço.\n- Hoje temos referência em cache de GRU → FCO por R$ 3.890.\n- Quer vigiar quedas? Mande: Me avise de GRU para FCO em abril até R$ 3.500.",
                },
              ],
            },
          },
        ],
      }),
    );

    const result = await answerQuestion({
      text: "qual melhor mês pra ir pra Roma?",
      now,
      history: [
        { role: "user", text: "oi" },
        { role: "assistant", text: "Olá! Como posso ajudar?" },
      ],
      capabilities: liveCashOnly,
      explore,
      env: { PROVIDER_MODE: "live", LLM_PROVIDER: "gemini", LLM_API_KEY: "test-key" },
      fetcher,
    });

    expect(result.source).toBe("llm");
    expect(result.suggestedOrigin).toBe("GRU");
    expect(result.suggestedDestination).toBe("FCO");
    expect(result.text).toContain("Abril a maio");
    expect(result.text).not.toContain("###");
    expect(result.text).not.toContain("**");
    expect(result.text).toContain("• Hoje temos");

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toContain("gemini-flash-lite-latest:generateContent");
    const body = JSON.parse(String(init?.body));
    expect(body.systemInstruction.parts[0].text).toContain("GRU → FCO em 2027-04-12: R$ 3.890");
    expect(body.systemInstruction.parts[0].text).toContain("ainda NÃO consulta disponibilidade real de assentos em milhas");
    expect(body.contents).toHaveLength(3);
    expect(body.contents[1]).toMatchObject({ role: "model" });
  });

  it("responde com fallback determinístico útil sobre Livelo quando a LLM está offline", async () => {
    const result = await answerQuestion({
      text: "vale transferir Livelo hoje?",
      now,
      capabilities: liveCashOnly,
      env: { PROVIDER_MODE: "mock" },
    });

    expect(result.source).toBe("fallback");
    expect(result.text).toContain("Livelo");
    expect(result.text).toContain("Smiles");
    expect(result.text).toContain("3,5:1");
    expect(result.text).toContain("TAP Miles&Go foi encerrada");
  });

  it("cai para fallback determinístico sem quebrar quando a API da LLM falha", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("rate limit", { status: 429 }));
    const result = await answerQuestion({
      text: "oi, o que você faz?",
      now,
      capabilities: liveCashOnly,
      env: { PROVIDER_MODE: "live", LLM_PROVIDER: "gemini", LLM_API_KEY: "test-key" },
      fetcher,
    });

    expect(result.source).toBe("fallback");
    expect(result.text).toContain("Travel Vision");
    expect(result.text).toContain("/explorar GRU");
  });

  it("inclui benchmarks reais de CPM e paridades verificadas no prompt de sistema", () => {
    const prompt = buildSystemPrompt(now, liveCashOnly);
    expect(prompt).toContain("Smiles: R$ 17,50/milheiro");
    expect(prompt).toContain("LATAM Pass: R$ 26,00/milheiro");
    expect(prompt).toContain("Livelo:");
    expect(prompt).toContain("Esfera:");
  });
});

it("remove URLs de vendedores e buscas genéricas geradas pela IA", async () => {
  const result = await answerQuestion({ text: "Qual site?", now, env: { APP_BASE_URL: "https://travel.test/",
    PROVIDER_MODE: "live", LLM_PROVIDER: "openai", LLM_API_KEY: "test" },
    fetcher: async () => Response.json({ choices: [{ message: { content:
      "Confira https://www.aviasales.com/ ou www.google.com/travel/flights e voeGOL.com.br/itineraries /api/voos/comprar?de=GRU&para=LIS&ida=2027-03-01" } }] }) });
  expect(result.text).toContain("https://travel.test/api/voos/comprar?de=GRU&para=LIS&ida=2027-03-01");
  expect(result.text).not.toMatch(/aviasales|google\.com|voegol/i);
});
