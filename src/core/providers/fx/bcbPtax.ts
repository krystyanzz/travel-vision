import { z } from "zod";
import { DAY_MS } from "../../cpm/engine";
import type { FxObservation } from "../../db/repository";
import { parsePtax } from "../../robots/robots/bcbPtax";

const endpoint = "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/";
const schema = z.object({ value: z.array(z.object({
  cotacaoCompra: z.number().positive(), cotacaoVenda: z.number().positive(),
  dataHoraCotacao: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/), tipoBoletim: z.string(),
})) });
const dateFormat = (date: Date) => [date.toISOString().slice(5, 10), date.getUTCFullYear()].join("-");

export async function fetchPtax(now: Date, fetcher: typeof fetch = fetch): Promise<FxObservation[]> {
  const start = dateFormat(new Date(now.getTime() - 7 * DAY_MS));
  const responses = await Promise.allSettled(["USD", "EUR", "CAD", "GBP"].map(async currency => {
    const url = new URL("CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)", endpoint);
    url.search = new URLSearchParams({ "@moeda": "'" + currency + "'", "@dataInicial": "'" + start + "'",
      "@dataFinalCotacao": "'" + dateFormat(now) + "'", "$format": "json" }).toString();
    const response = await fetcher(url, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!response.ok) throw new Error("PTAX indisponível.");
    return parsePtax(currency, schema.parse(await response.json()).value).map(rate => ({
      ...rate, quotedAt: new Date(rate.quotedAt).toISOString(),
    }));
  }));
  return responses.flatMap(result => result.status === "fulfilled" ? result.value : []);
}
