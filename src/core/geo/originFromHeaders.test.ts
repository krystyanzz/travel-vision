import { describe, expect, it } from "vitest";
import { resolveOriginFromHeaders } from "./originFromHeaders";

describe("resolveOriginFromHeaders", () => {
  it("detecta o aeroporto brasileiro mais próximo via coordenadas aproximadas da Vercel", () => {
    // Vitória (ES)
    const vix = resolveOriginFromHeaders({
      "x-vercel-ip-country": "BR",
      "x-vercel-ip-latitude": "-20.3155",
      "x-vercel-ip-longitude": "-40.3128",
    });
    expect(vix).toMatchObject({ airport: "VIX", fallbackHub: "CNF", city: "Vitória", source: "coords" });

    // São Paulo (SP)
    const sp = resolveOriginFromHeaders({
      "x-vercel-ip-country": "BR",
      "x-vercel-ip-latitude": "-23.5505",
      "x-vercel-ip-longitude": "-46.6333",
    });
    expect(sp).toMatchObject({ airport: "GRU", fallbackHub: "GRU", source: "coords" });

    // Recife (PE)
    const rec = resolveOriginFromHeaders({
      "x-vercel-ip-country": "BR",
      "x-vercel-ip-latitude": "-8.0476",
      "x-vercel-ip-longitude": "-34.877",
    });
    expect(rec).toMatchObject({ airport: "REC", fallbackHub: "REC", source: "coords" });

    // Porto Alegre (RS) -> POA com fallback GRU
    const poa = resolveOriginFromHeaders({
      "x-vercel-ip-country": "BR",
      "x-vercel-ip-latitude": "-30.0346",
      "x-vercel-ip-longitude": "-51.2177",
    });
    expect(poa).toMatchObject({ airport: "POA", fallbackHub: "GRU", source: "coords" });
  });

  it("usa UF (x-vercel-ip-country-region) quando coordenadas não estiverem presentes", () => {
    const rj = resolveOriginFromHeaders({
      "x-vercel-ip-country": "BR",
      "x-vercel-ip-country-region": "RJ",
    });
    expect(rj).toMatchObject({ airport: "GIG", fallbackHub: "GIG", source: "region" });

    const es = resolveOriginFromHeaders({
      "x-vercel-ip-country": "BR",
      "x-vercel-ip-country-region": "ES",
    });
    expect(es).toMatchObject({ airport: "VIX", fallbackHub: "GIG", source: "region" });
  });

  it("retorna null silenciosamente para visitantes fora do Brasil ou sem cabeçalhos", () => {
    expect(
      resolveOriginFromHeaders({
        "x-vercel-ip-country": "PT",
        "x-vercel-ip-latitude": "38.7223",
        "x-vercel-ip-longitude": "-9.1393",
      }),
    ).toEqual({ airport: null, fallbackHub: null, city: null, source: "none" });

    expect(resolveOriginFromHeaders({})).toEqual({ airport: null, fallbackHub: null, city: null, source: "none" });
  });
});
