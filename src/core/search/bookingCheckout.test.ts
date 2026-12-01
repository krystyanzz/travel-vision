import { describe, expect, it } from "vitest";
import {
  buildDirectCheckoutPath,
  isSafeCheckoutUrl,
  parsePostDataPairs,
  pickBestBookingOption,
  renderAutoSubmitCheckoutHtml,
} from "./bookingCheckout";

describe("bookingCheckout — checkout direto da passagem", () => {
  it("monta URL interna de checkout preservando rota, data, companhia e booking_token", () => {
    const path = buildDirectCheckoutPath({
      bookingToken: "tok_123",
      origin: "gru",
      destination: "mco",
      departDate: "2027-02-25",
      carrier: "cm",
      cabin: "economy",
    });
    expect(path).toBe("/api/voos/comprar?token=tok_123&de=GRU&para=MCO&ida=2027-02-25&cabine=economy&cia=CM");
  });

  it("prioriza compra direta na companhia aérea acima de OTAs e bloqueia OTAs estrangeiras", () => {
    const picked = pickBestBookingOption([
      {
        together: {
          book_with: "Gotogate",
          airline: false,
          price: 2100,
          booking_request: { url: "https://www.google.com/travel/clk/f", post_data: "u=gotogate" },
        },
      },
      {
        together: {
          book_with: "Decolar",
          airline: false,
          price: 2300,
          booking_request: { url: "https://www.google.com/travel/clk/f", post_data: "u=decolar" },
        },
      },
      {
        together: {
          book_with: "Copa Airlines",
          airline: true,
          price: 2450,
          booking_request: { url: "https://www.google.com/travel/clk/f", post_data: "u=copa_signed_payload" },
        },
      },
    ]);

    expect(picked).toEqual({
      url: "https://www.google.com/travel/clk/f",
      postData: "u=copa_signed_payload",
      bookWith: "Copa Airlines",
      isAirline: true,
    });
  });

  it("descarta OTAs estrangeiras quando são a única opção (forçando fallback para a companhia/Decolar)", () => {
    const picked = pickBestBookingOption([
      {
        together: {
          book_with: "Mytrip",
          airline: false,
          price: 2100,
          booking_request: { url: "https://www.google.com/travel/clk/f", post_data: "u=mytrip" },
        },
      },
    ]);
    expect(picked).toBeNull();
  });

  it("rejeita URLs inseguras (javascript:, http:, localhost)", () => {
    expect(isSafeCheckoutUrl("https://www.google.com/travel/clk/f")).toBe(true);
    expect(isSafeCheckoutUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeCheckoutUrl("http://www.google.com/travel/clk/f")).toBe(false);
    expect(isSafeCheckoutUrl("https://localhost/foo")).toBe(false);
  });

  it("gera HTML de auto-submit escapando qualquer caractere especial contra XSS", () => {
    expect(parsePostDataPairs("u=___W7z-oAY")).toEqual([["u", "___W7z-oAY"]]);
    const html = renderAutoSubmitCheckoutHtml({
      targetUrl: "https://www.google.com/travel/clk/f",
      postData: "u=___W7z-oAY",
      sellerName: 'Copa <script>"Airlines"</script>',
      fallbackUrl: "https://shopping.copaair.com/?sf=br",
    });
    expect(html).toContain('action="https://www.google.com/travel/clk/f"');
    expect(html).toContain('name="u" value="___W7z-oAY"');
    expect(html).not.toContain("<script>\"Airlines\"</script>");
    expect(html).toContain("Copa &lt;script&gt;&quot;Airlines&quot;&lt;/script&gt;");
  });
});
