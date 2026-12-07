export interface HomeCopy {
  desktopLead: string;
  mobileKicker: string;
  mobileLead: string;
  mobileTelegramSub: string;
  mobileTelegramExample: string;
  mobileTelegramSummary: string;
}

/**
 * Promessa unificada da Home (Desktop e Mobile) alinhada às fontes realmente ativas.
 * Quando `awardLive` é `false`, destaca preços reais em dinheiro + ponto de equilíbrio em milhas
 * (sem prometer busca ao vivo de assentos em milhas).
 */
export function homeCopy(awardLive: boolean): HomeCopy {
  if (awardLive) {
    return {
      desktopLead: "Compare tarifas reais em dinheiro e resgates em milhas para saber exatamente qual compensa mais.",
      mobileKicker: "Passagens em dinheiro e em milhas",
      mobileLead:
        "Buscamos em dinheiro e em milhas, dizemos qual compensa mais e levamos você direto ao site da companhia.",
      mobileTelegramSub:
        "Nosso bot vigia tarifas e milhas em segundo plano e avisa no Telegram assim que bater seu teto.",
      mobileTelegramExample: "GRU pra Europa em executiva até 90k milhas",
      mobileTelegramSummary: "GRU → Europa · Executiva até 90 mil milhas",
    };
  }
  return {
    desktopLead: "Veja preços reais em dinheiro e descubra na hora o ponto de equilíbrio em milhas antes de emitir.",
    mobileKicker: "Preços reais em dinheiro + conta de milhas",
    mobileLead:
      "Buscamos preços reais em dinheiro, calculamos até quantas milhas compensa emitir e levamos você direto ao site da companhia.",
    mobileTelegramSub:
      "Nosso bot vigia tarifas reais em segundo plano e avisa no Telegram assim que bater seu teto de preço.",
    mobileTelegramExample: "GRU pra Lisboa em março até R$ 3.000",
    mobileTelegramSummary: "GRU → LIS · Econômica até R$ 3.000",
  };
}
