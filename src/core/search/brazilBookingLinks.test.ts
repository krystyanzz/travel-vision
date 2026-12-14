import { describe, expect, it } from "vitest";
import {
  buildAirlineDirectUrl,
  buildDecolarUrl,
  buildSkyscannerBrUrl,
  isBrazilianBookingUrl,
  resolveBrazilianPartnerAction,
  sanitizeBrazilianSeller,
} from "./brazilBookingLinks";

describe("brazilBookingLinks — compra direta na companhia ou site do Brasil", () => {
  it("prioriza checkout direto (/api/voos/comprar) quando há booking_token do voo", () => {
    const action = resolveBrazilianPartnerAction({
      rawUrl: "/api/voos/comprar?token=abc&de=GRU&para=MCO&ida=2027-02-25&cia=CM&cabine=economy",
      origin: "GRU",
      destination: "MCO",
      departDate: "2027-02-25",
      cabin: "economy",
      carrier: "CM",
      carrierName: "Copa Airlines",
    });

    expect(action.url).toBe("/api/voos/comprar?token=abc&de=GRU&para=MCO&ida=2027-02-25&cia=CM&cabine=economy");
    expect(action.label).toBe("Comprar esta tarifa");
    expect(action.targetName).toBe("Copa Airlines");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  const trip = { origin: "GRU", destination: "EZE", departDate: "2027-10-15" };

  it.each(["AD", "G3", "LA", "JJ", "TP", "ET", "AR", "H2"])("não inventa checkout para %s", carrier => {
    expect(buildAirlineDirectUrl({ ...trip, carrier })).toBeNull();
    const action = resolveBrazilianPartnerAction({ ...trip, carrier });
    expect(action.url).toBe(buildDecolarUrl(trip));
    expect(action.label).toBe("Pesquisar esta viagem");
  });

  it("preserva a cabine na Copa e não converte primeira em executiva", () => {
    expect(buildAirlineDirectUrl({ ...trip, carrier: "CM", cabin: "business" })?.url).toContain("cabin=business");
    expect(buildAirlineDirectUrl({ ...trip, carrier: "CM", cabin: "first" })).toBeNull();
  });

  it.each(["https://www.aviasales.com/search/GRU1510EZE1?marker=42", "https://www.google.com/travel/flights?tfs=abc"])(
    "substitui OTA estrangeira e lista genérica (%s) por Decolar BR (econômica) ou Skyscanner BR (executiva)",
    (rawUrl) => {
      expect(resolveBrazilianPartnerAction({ ...trip, rawUrl, carrier: "AD", cabin: "economy" })).toMatchObject({
        url: buildDecolarUrl(trip),
        targetName: "Decolar",
        kind: "search",
        label: "Pesquisar esta viagem",
      });
      expect(resolveBrazilianPartnerAction({ ...trip, rawUrl, carrier: "AD", cabin: "business" })).toMatchObject({
        url: buildSkyscannerBrUrl({ ...trip, cabin: "business" }),
        targetName: "Skyscanner BR",
        kind: "search",
        label: "Pesquisar esta viagem",
      });
    },
  );

  it("preserva o checkout de provedor identificado com parâmetros próprios", () => {
    const rawUrl = "https://www.google.com/travel/clk/f?u=checkout";
    expect(resolveBrazilianPartnerAction({ ...trip, rawUrl, carrier: "AD" }))
      .toMatchObject({ url: rawUrl, kind: "checkout", label: "Comprar esta tarifa" });
  });

  it("distingue portal de tarifa e ignora endereços desativados", () => {
    expect(resolveBrazilianPartnerAction({ ...trip, rawUrl: "https://www.voeazul.com.br/" }).label).toBe("Abrir site oficial");
    expect(resolveBrazilianPartnerAction({ ...trip, rawUrl: "https://www.voegol.com.br/itineraries?from=GRU" }).url)
      .toBe(buildDecolarUrl(trip));
  });

  it("usa Skyscanner Brasil (.com.br) quando a cabine é executiva/primeira/premium sem cia direta", () => {
    const action = resolveBrazilianPartnerAction({
      rawUrl: null,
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
    expect(action.label).toBe("Pesquisar esta viagem");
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
