import { describe, expect, it } from "vitest";
import { previewMobileHomeQuery } from "./mobileHomePreview";

describe("previewMobileHomeQuery", () => {
  it("interpreta pedido de milhas com mês e destino", () => {
    const res = previewMobileHomeQuery("Milhas pra Lisboa em dezembro");
    expect(res).toMatchObject({
      destCode: "LIS",
      destCity: "Lisboa",
      whenLabel: "Dezembro",
      paymentLabel: "Milhas",
      matched: true,
    });
  });

  it("interpreta busca de mês mais barato para Orlando", () => {
    const res = previewMobileHomeQuery("Mês mais barato pra Orlando", "GRU");
    expect(res).toMatchObject({
      originCode: "GRU",
      originCity: "São Paulo",
      destCode: "MCO",
      destCity: "Orlando",
      whenLabel: "Mês mais barato",
      paymentLabel: "Dinheiro e milhas",
      capLabel: "Menor tarifa real",
      matched: true,
    });
  });

  it("interpreta pedido com teto em reais como pagamento em dinheiro", () => {
    const res = previewMobileHomeQuery("Recife em novembro até R$ 900");
    expect(res).toMatchObject({
      destCode: "REC",
      destCity: "Recife",
      whenLabel: "Novembro",
      paymentLabel: "Dinheiro",
      capLabel: "Até R$ 900",
      matched: true,
    });
  });
});
