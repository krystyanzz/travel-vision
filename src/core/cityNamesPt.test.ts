import { describe, expect, it } from "vitest";
import { airport, place, searchAirports } from "./airportsDb";

describe("nomes de cidade em português do Brasil", () => {
  it("destinos comuns aparecem como o brasileiro fala", () => {
    expect(airport("LIS")?.city).toBe("Lisboa");
    expect(airport("FCO")?.city).toBe("Roma");
    expect(airport("MUC")?.city).toBe("Munique");
    expect(airport("JFK")?.city).toBe("Nova York");
  });

  it("aeroportos cuja base traz o município do aeroporto mostram a cidade de verdade", () => {
    expect(airport("MXP")?.city).toBe("Milão");
    expect(airport("BRU")?.city).toBe("Bruxelas");
    expect(airport("CDG")?.city).toBe("Paris");
    expect(place("ATH")?.city).toBe("Atenas");
  });

  it("corrige grafia da base e preserva cidades que já estão certas", () => {
    expect(airport("GIG")?.city).toBe("Rio de Janeiro");
    expect(airport("VIX")?.city).toBe("Vitória");
  });

  it("a busca encontra o destino pelo nome em português", () => {
    expect(searchAirports("lisboa")[0]?.iata).toBe("LIS");
  });
});
