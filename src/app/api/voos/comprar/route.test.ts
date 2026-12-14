import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";
import { salesEnd } from "@/core/search/query";

const request = (query: string) => new Request("http://localhost/api/voos/comprar?de=GRU&para=EZE&cia=AD&" + query);
afterEach(() => vi.unstubAllEnvs());

it("abre uma nova pesquisa com a cabine escolhida, sem gerar a antiga URL da Azul", async () => {
  vi.stubEnv("SKYSCANNER_AFFILIATE_BASE_URL", "");
  const res = await GET(request("ida=" + salesEnd() + "&cabine=business"));
  expect(res.status).toBe(302);
  const destination = new URL(res.headers.get("location")!);
  expect(destination.hostname).toBe("www.skyscanner.com.br");
  expect(destination.searchParams.get("cabinclass")).toBe("business");
});

it.each([["curto", "INVALID"], ["a".repeat(30), "UNAVAILABLE"]])("explica a indisponibilidade do checkout %s", async (token, reason) => {
  vi.stubEnv("SERPAPI_API_KEY", "");
  const res = await GET(request("ida=" + salesEnd() + "&token=" + token));
  expect(res.headers.get("X-TV-Booking")).toBe(reason);
  expect(res.headers.get("location")).toBeNull();
  expect(await res.text()).toContain("Pesquisar esta viagem");
});

it("rejeita datas fora do horizonte com uma mensagem útil", async () => {
  const res = await GET(request("ida=2099-10-01"));
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: expect.stringContaining("330") });
});
