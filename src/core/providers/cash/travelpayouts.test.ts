import { describe, expect, it } from "vitest";
import { TravelpayoutsCashProvider } from "./travelpayouts";

const NOW = new Date("2026-12-07T12:00:00Z");

function makeRow(day: number, price: number) {
  return {
    origin: "GRU",
    destination: "REC",
    origin_airport: "GRU",
    destination_airport: "REC",
    price,
    airline: "G3",
    flight_number: 1500 + day,
    departure_at: `2027-01-${String(day).padStart(2, "0")}T10:00:00-03:00`,
    transfers: 0,
    duration_to: 190,
  };
}

describe("TravelpayoutsCashProvider partial/complete semantics (E2)", () => {
  it("marks fetchMonthFares as partial=true when response hits the 30-row limit", async () => {
    const rows = Array.from({ length: 30 }, (_, idx) => makeRow((idx % 28) + 1, 500 + idx * 10));
    const provider = new TravelpayoutsCashProvider({
      apiKey: "test-token",
      now: () => NOW,
      fetcher: async () => new Response(JSON.stringify({ success: true, data: rows }), { status: 200 }),
    });

    const res = await provider.fetchMonthFares("GRU", "REC", "2027-01");
    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.fares).toHaveLength(30);
      expect(res.partial).toBe(true);
    }
  });

  it("marks fetchMonthFares as partial=false when fewer than 30 rows are returned", async () => {
    const rows = [makeRow(5, 620), makeRow(12, 710)];
    const provider = new TravelpayoutsCashProvider({
      apiKey: "test-token",
      now: () => NOW,
      fetcher: async () => new Response(JSON.stringify({ success: true, data: rows }), { status: 200 }),
    });

    const res = await provider.fetchMonthFares("GRU", "REC", "2027-01");
    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.fares).toHaveLength(2);
      expect(res.partial).toBe(false);
    }
  });

  it("marks fetchExploreFares as partial=true when rows hit requested limit", async () => {
    const rows = Array.from({ length: 5 }, (_, idx) => makeRow(idx + 1, 500 + idx * 20));
    const provider = new TravelpayoutsCashProvider({
      apiKey: "test-token",
      now: () => NOW,
      fetcher: async () => new Response(JSON.stringify({ success: true, data: rows }), { status: 200 }),
    });

    const res = await provider.fetchExploreFares("GRU", "REC", 5);
    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.partial).toBe(true);
    }
  });
});

describe("TravelpayoutsCashProvider sourceKey", () => {
  it("usa identidade estável sem o preço: o mesmo voo em 2 preços gera a mesma sourceKey", async () => {
    const provider = new TravelpayoutsCashProvider({
      apiKey: "test-token",
      now: () => NOW,
      fetcher: async () => new Response(JSON.stringify({ success: true, data: [makeRow(5, 550), makeRow(5, 400)] }), { status: 200 }),
    });

    const res = await provider.fetchMonthFares("GRU", "REC", "2027-01");
    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.fares.map(fare => fare.price.amount)).toEqual([550, 400]);
      expect(new Set(res.fares.map(fare => fare.sourceKey))).toEqual(new Set(["GRU|REC|2027-01-05T10:00:00-03:00|G3|G31505|0"]));
    }
  });
});
