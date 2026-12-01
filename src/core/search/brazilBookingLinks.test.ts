import { describe, expect, it } from "vitest";
import {
  buildDecolarUrl,
  buildSkyscannerBrUrl,
  isBrazilianBookingUrl,
  resolveBrazilianPartnerAction,
  sanitizeBrazilianSeller,
} from "./brazilBookingLinks";

describe("brazilBookingLinks — somente sites do Brasil para compra em dinheiro", () => {
  it("substitui links estrangeiros (Aviasales, Trip.com, Kiwi) por Decolar Brasil em econômica", () => {
    const action = resolveBrazilianPartnerAction({
      rawUrl: "https://www.aviasales.com/search/GRU1003LIS1?t=x&marker=812384",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-10",
      returnDate: "2027-03-24",
      cabin: "economy",
    });

    expect(action.url).toBe(
      buildDecolarUrl({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", returnDate: "2027-03-24" }),
    );
    expect(action.url).toContain("https://www.decolar.com/shop/flights/results/roundtrip/GRU/LIS/2027-03-10/2027-03-24/1/0/0");
    expect(action.label).toBe("Ver na Decolar");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  it("usa Skyscanner Brasil (.com.br) quando a cabine é executiva/primeira/premium", () => {
    const action = resolveBrazilianPartnerAction({
      rawUrl: "https://www.aviasales.com/search/GRU1003LIS1",
      origin: "GRU",
      destination: "LIS",
      departDate: "2027-03-10",
      cabin: "business",
    });

    expect(action.url).toBe(
      buildSkyscannerBrUrl({ origin: "GRU", destination: "LIS", departDate: "2027-03-10", cabin: "business" }),
    );
    expect(action.url).toContain("https://www.skyscanner.com.br/transporte/passagens-aereas/gru/lis/270310/");
    expect(action.url).toContain("cabinclass=business");
    expect(action.url).toContain("currency=BRL");
    expect(action.label).toBe("Ver no Skyscanner BR");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  it("força português do Brasil e BRL em links do Google Voos", () => {
    const action = resolveBrazilianPartnerAction({
      rawUrl: "https://www.google.com/travel/flights?tfs=abc&hl=en&gl=US&curr=USD",
      origin: "GRU",
      destination: "MIA",
      departDate: "2027-04-05",
      cabin: "economy",
    });

    const parsed = new URL(action.url);
    expect(parsed.hostname).toBe("www.google.com");
    expect(parsed.searchParams.get("hl")).toBe("pt-BR");
    expect(parsed.searchParams.get("gl")).toBe("BR");
    expect(parsed.searchParams.get("curr")).toBe("BRL");
    expect(action.label).toBe("Ver no Google Voos");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  it("preserva sites brasileiros nativos e rejeita domínios gringos", () => {
    expect(isBrazilianBookingUrl("https://www.voegol.com.br/passagens")).toBe(true);
    expect(isBrazilianBookingUrl("https://www.voeazul.com.br/br/pt/home")).toBe(true);
    expect(isBrazilianBookingUrl("https://www.latamairlines.com/br/pt/ofertas")).toBe(true);
    expect(isBrazilianBookingUrl("https://www.flytap.com/pt-br/voos")).toBe(true);
    expect(isBrazilianBookingUrl("https://www.decolar.com/shop/flights/results/oneway/GRU/REC/2027-02-10/1/0/0")).toBe(true);
    expect(isBrazilianBookingUrl("https://www.aviasales.com/search/GRU1002REC1")).toBe(false);
    expect(isBrazilianBookingUrl("https://www.trip.com/flights")).toBe(false);
    expect(isBrazilianBookingUrl("https://www.kiwi.com/en/")).toBe(false);
  });

  it("remove nomes de OTAs estrangeiras e preserva companhias/agências brasileiras", () => {
    expect(sanitizeBrazilianSeller("Trip.com")).toBeNull();
    expect(sanitizeBrazilianSeller("Kiwi.com")).toBeNull();
    expect(sanitizeBrazilianSeller("Mytrip")).toBeNull();
    expect(sanitizeBrazilianSeller("Gotogate")).toBeNull();
    expect(sanitizeBrazilianSeller("Aviasales")).toBeNull();
    expect(sanitizeBrazilianSeller("Decolar")).toBe("Decolar");
    expect(sanitizeBrazilianSeller("LATAM")).toBe("LATAM");
    expect(sanitizeBrazilianSeller("Google Flights")).toBe("Google Voos");
  });
});
