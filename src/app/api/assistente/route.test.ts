import { expect, it } from "vitest";
import { POST } from "./route";
import { parse } from "@/core/assistant/parse";
import { airlineName } from "@/core/partners/partners";
import { airportSummary } from "@/components/airportSummary";

it.each([{ text: 123 }, { parsed: {} }, { text: "Oi", previous: {} }, { text: "   " }])("rejeita corpo inválido %o", async body => {
  const result = await POST(new Request("http://localhost/api/assistente", { method: "POST", body: JSON.stringify(body) }));
  expect(result.status).toBe(400);
  expect(await result.json()).toHaveProperty("error");
});

it("resolve Argentina sem perder outubro e exibe os nomes dos catálogos", () => {
  const result = parse("de GRU para Argentina em outubro/27", { today: new Date("2026-12-14") });
  expect(result.destination?.code).toBe("EZE");
  expect(result.dateWindow?.from).toBe("2027-10-01");
  expect(airlineName("OB")).toBe("Boliviana de Aviación");
  expect(airportSummary("SAW")).toMatchObject({ country: "TR", city: "Istambul", lat: 40.8986 });
});
