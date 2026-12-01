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
    expect(action.label).toBe("Comprar na Copa Airlines");
    expect(action.targetName).toBe("Copa Airlines");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  it("substitui tela genérica do Google Voos pelo site direto da companhia aérea em PT-BR/BRL", () => {
    const action = resolveBrazilianPartnerAction({
      rawUrl: "https://www.google.com/travel/flights?tfs=abc&hl=en&gl=US&curr=USD",
      origin: "MCO",
      destination: "GRU",
      departDate: "2027-03-11",
      cabin: "economy",
      carrier: "LA",
    });

    expect(action.url).toContain("https://www.latamairlines.com/br/pt/ofertas-voos?");
    expect(action.url).toContain("origin=MCO");
    expect(action.url).toContain("destination=GRU");
    expect(action.url).toContain("trip=OW");
    expect(action.label).toBe("Comprar na LATAM");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  it("gera links diretos em PT-BR/BRL para Copa, Azul, GOL e TAP", () => {
    const copa = buildAirlineDirectUrl({ carrier: "CM", origin: "GRU", destination: "MCO", departDate: "2027-02-25" });
    expect(copa?.url).toContain("https://shopping.copaair.com/");
    expect(copa?.url).toContain("area1=GRU");
    expect(copa?.url).toContain("area2=MCO");
    expect(copa?.url).toContain("sf=br");
    expect(copa?.label).toBe("Comprar na Copa Airlines");

    const azul = buildAirlineDirectUrl({ carrier: "AD", origin: "VCP", destination: "REC", departDate: "2027-04-10" });
    expect(azul?.url).toContain("https://www.voeazul.com.br/br/pt/home/selecao-voo?");
    expect(azul?.url).toContain("cc=BRL");
    expect(azul?.label).toBe("Comprar na Azul");

    const gol = buildAirlineDirectUrl({ carrier: "G3", origin: "GRU", destination: "GIG", departDate: "2027-04-10" });
    expect(gol?.url).toContain("https://www.voegol.com.br/itineraries?");
    expect(gol?.label).toBe("Comprar na GOL");

    const tap = buildAirlineDirectUrl({ carrier: "TP", origin: "GRU", destination: "LIS", departDate: "2027-05-10" });
    expect(tap?.url).toContain("https://booking.flytap.com/booking?");
    expect(tap?.url).toContain("market=BR");
    expect(tap?.label).toBe("Comprar na TAP");
  });

  it("substitui links estrangeiros (Aviasales, Trip.com, Kiwi) por Decolar Brasil em econômica quando a cia não tem link direto", () => {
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
    expect(action.label).toBe("Comprar na Decolar");
    expect(isBrazilianBookingUrl(action.url)).toBe(true);
  });

  it("usa Skyscanner Brasil (.com.br) quando a cabine é executiva/primeira/premium sem cia direta", () => {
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
    expect(action.label).toBe("Comprar no Skyscanner BR");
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
