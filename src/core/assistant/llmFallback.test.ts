import { describe, expect, it, vi } from "vitest";
import { parse } from "./parse";
import { enhanceParsedWithLlmFallback, shouldAttemptLlmFallback } from "./llmFallback";

describe("Assistant optional LLM fallback (Sprint B3)", () => {
  const today = new Date("2026-12-07T12:00:00Z");

  it("does not invoke fetch when LLM_PROVIDER is disabled/unset or when deterministic parser already succeeded", async () => {
    const fetchSpy = vi.fn();
    const clearParsed = parse("voo de GRU pra LIS dia 15/01/2027", { today, home: "GRU" });
    expect(shouldAttemptLlmFallback("voo de GRU pra LIS dia 15/01/2027", clearParsed)).toBe(false);

    const unresolved = parse("quero viajar pro nordeste nas férias de julho", { today, home: "GRU" });
    expect(shouldAttemptLlmFallback("quero viajar pro nordeste nas férias de julho", unresolved)).toBe(true);

    const resDisabled = await enhanceParsedWithLlmFallback(
      "quero viajar pro nordeste nas férias de julho",
      unresolved,
      { today, home: "GRU" },
      { env: { LLM_PROVIDER: "disabled", LLM_API_KEY: "test-key" }, fetchImpl: fetchSpy as unknown as typeof fetch },
    );
    expect(resDisabled).toEqual(unresolved);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enriches unresolved colloquial Portuguese query via Gemini Structured Output and validates against airportsDb", async () => {
    const text = "quero viajar pro nordeste por uma semana em julho de 2027";
    const unresolved = parse(text, { today, home: "GRU" });
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      intent: "ferias",
                      originCode: "GRU",
                      destinationCode: "REC",
                      departDate: null,
                      returnDate: null,
                      fromMonth: "2027-07",
                      toMonth: "2027-07",
                      minDays: 6,
                      maxDays: 8,
                      cabin: "economy",
                      directOnly: false,
                      prefersMiles: false,
                      maxPriceBrl: 1500,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const enriched = await enhanceParsedWithLlmFallback(
      text,
      unresolved,
      { today, home: "GRU" },
      {
        env: { LLM_PROVIDER: "gemini", LLM_API_KEY: "dummy-key", LLM_MODEL: "gemini-2.5-flash" },
        fetchImpl: mockFetch as unknown as typeof fetch,
      },
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(enriched.intent).toBe("ferias");
    expect(enriched.origin?.code).toBe("GRU");
    expect(enriched.destination?.code).toBe("REC");
    expect(enriched.period).toEqual({ fromMonth: "2027-07", toMonth: "2027-07" });
    // Deterministic "uma semana" (6-9 days) is preserved over LLM estimate
    expect(enriched.duration).toEqual({ min: 6, max: 9 });
    expect(enriched.maxPrice).toBe(1500);
    expect(enriched.missing).toEqual([]);
  });

  it("rejects hallucinated IATA codes and past dates returned by LLM", async () => {
    const text = "me leva pra algum lugar legal ano que vem";
    const unresolved = parse(text, { today, home: "GRU" });
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: "buscar",
                  originCode: "GRU",
                  destinationCode: "ZZZ",
                  departDate: "2020-01-01",
                  returnDate: null,
                  fromMonth: null,
                  toMonth: null,
                  minDays: null,
                  maxDays: null,
                  cabin: null,
                  directOnly: false,
                  prefersMiles: false,
                  maxPriceBrl: null,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await enhanceParsedWithLlmFallback(
      text,
      unresolved,
      { today, home: "GRU" },
      {
        env: { LLM_PROVIDER: "openai", LLM_API_KEY: "dummy-key", LLM_MODEL: "gpt-4o-mini" },
        fetchImpl: mockFetch as unknown as typeof fetch,
      },
    );

    // Hallucinated ZZZ and past date 2020-01-01 must NOT be accepted
    expect(result.destination).toBeNull();
    expect(result.departDate).toBeNull();
  });

  it("falls back silently to deterministic parsed result on HTTP error or invalid JSON", async () => {
    const text = "quero viajar barato nas férias";
    const unresolved = parse(text, { today, home: "GRU" });
    const failingFetch = vi.fn().mockRejectedValue(new Error("timeout"));

    const result = await enhanceParsedWithLlmFallback(
      text,
      unresolved,
      { today, home: "GRU" },
      {
        env: { LLM_PROVIDER: "gemini", LLM_API_KEY: "dummy-key" },
        fetchImpl: failingFetch as unknown as typeof fetch,
      },
    );

    expect(result).toEqual(unresolved);
  });

  it("preserves ambiguity when LLM returns empty/non-option and resolves only when LLM picks an exact option", async () => {
    const text = "voos para san jose dia 10/01/2027";
    const ambiguousParsed = parse(text, { today, home: "GRU" });
    expect(ambiguousParsed.ambiguous.length).toBeGreaterThan(0);

    // Case 1: LLM returns {} -> ambiguity MUST remain intact
    const emptyFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const kept = await enhanceParsedWithLlmFallback(
      text,
      ambiguousParsed,
      { today, home: "GRU" },
      { env: { LLM_PROVIDER: "gemini", LLM_API_KEY: "dummy" }, fetchImpl: emptyFetch as unknown as typeof fetch },
    );
    expect(kept.ambiguous).toEqual(ambiguousParsed.ambiguous);

    // Case 2: LLM picks a valid option from ambiguous.options -> resolves cleanly
    const targetOption = ambiguousParsed.ambiguous[0].options[1] ?? ambiguousParsed.ambiguous[0].options[0];
    const resolvedFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ destinationCode: targetOption.code }) }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const resolved = await enhanceParsedWithLlmFallback(
      text,
      ambiguousParsed,
      { today, home: "GRU" },
      { env: { LLM_PROVIDER: "gemini", LLM_API_KEY: "dummy" }, fetchImpl: resolvedFetch as unknown as typeof fetch },
    );
    expect(resolved.destination?.code).toBe(targetOption.code);
    expect(resolved.ambiguous).toEqual([]);
  });

  it("matches parser default ferias duration (14-21d), tracks assumed values and sets originFromHome when invalid originCode falls back to home", async () => {
    const text = "quero ferias no nordeste em julho de 2027";
    const base = parse(text, { today, home: "GRU" });
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      intent: "ferias",
                      originCode: "ZZZ",
                      destinationCode: "REC",
                      fromMonth: "2027-07",
                      toMonth: "2027-07",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const enriched = await enhanceParsedWithLlmFallback(
      text,
      { ...base, origin: null, originFromHome: false },
      { today, home: "GRU" },
      { env: { LLM_PROVIDER: "gemini", LLM_API_KEY: "dummy" }, fetchImpl: mockFetch as unknown as typeof fetch },
    );

    expect(enriched.origin?.code).toBe("GRU");
    expect(enriched.originFromHome).toBe(true);
    expect(enriched.duration).toEqual({ min: 14, max: 21 });
    expect(enriched.assumed).toContain("de 14 a 21 dias");
    expect(enriched.assumed.some((item) => item.includes("REC"))).toBe(true);
  });
});
