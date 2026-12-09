import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { awardOfferV2Schema } from "../contracts";
import {
  buildCommunityReportCreateSchema,
  communityReportCreateResponseSchema,
  communityReportsListResponseSchema,
  type CommunityReportCreateInput,
} from "../contracts/communityReports";
import { resetRateLimitsForTest } from "../http/rateLimit";
import {
  aggregateCommunityReports,
  CommunityReportRejected,
  communityReportWeight,
  computeReporterHash,
  deleteCommunityReport,
  hashReceiptToken,
  listCommunityAggregates,
  MemoryCommunityReportsStore,
  PostgresCommunityReportsStore,
  safeEqualHex,
  setCommunityReportsStoreForTest,
  submitCommunityReport,
  validateCommunityReportPlausibility,
  type StoredCommunityReport,
} from "./community";
import { GET as getReports, POST as postReport } from "../../app/api/v2/awards/reports/route";
import { DELETE as deleteReport } from "../../app/api/v2/awards/reports/[id]/route";

const NOW = new Date("2026-12-09T15:00:00Z");
const SECRET = "test-secret-community-0123456789";
const HOUR = 3_600_000;

const baseInput: CommunityReportCreateInput = {
  origin: "GRU",
  destination: "LIS",
  departDate: "2027-02-10",
  cabin: "economy",
  program: "smiles",
  miles: 60_000,
  taxesBrl: 350,
};

let seq = 0;
function stored(overrides: Partial<StoredCommunityReport> = {}): StoredCommunityReport {
  seq++;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    origin: "GRU",
    destination: "LIS",
    departDate: "2027-02-10",
    cabin: "economy",
    program: "smiles",
    miles: 60_000,
    taxesBrl: 350,
    operatingCarrier: null,
    stops: null,
    seatsObserved: null,
    qualifiers: [],
    reliability: 1,
    reporterHash: `reporter-${seq}`.padEnd(64, "0"),
    receiptHash: "f".repeat(64),
    idempotencyKeyHash: null,
    reportedAt: new Date(NOW.getTime() - HOUR).toISOString(),
    expiresAt: new Date(NOW.getTime() + 47 * HOUR).toISOString(),
    ...overrides,
  };
}

describe("communityReportCreateSchema (LGPD, schema fechado)", () => {
  const schema = buildCommunityReportCreateSchema(() => NOW);

  it("aceita relato mínimo válido", () => {
    expect(schema.safeParse(baseInput).success).toBe(true);
  });

  it("rejeita campos extras (texto livre, CPF, PNR, URL)", () => {
    for (const extra of [{ note: "vi no app" }, { cpf: "12345678900" }, { pnr: "ABC123" }, { screenshotUrl: "https://x.y/z.png" }]) {
      expect(schema.safeParse({ ...baseInput, ...extra }).success).toBe(false);
    }
  });

  it("rejeita origem igual ao destino, data passada, > 365 dias e milhas fora da faixa", () => {
    expect(schema.safeParse({ ...baseInput, destination: "GRU" }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, departDate: "2026-12-08" }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, departDate: "2027-12-31" }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, miles: 1_999 }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, miles: 1_500_001 }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, taxesBrl: 15_000.01 }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, stops: 4 }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, seatsObserved: 10 }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, qualifiers: ["free_text"] }).success).toBe(false);
    expect(schema.safeParse({ ...baseInput, qualifiers: ["promotion", "promotion"] }).success).toBe(false);
  });

  it("aceita hoje (fuso São Paulo) e qualificadores válidos", () => {
    const parsed = schema.safeParse({
      ...baseInput,
      departDate: "2026-12-09",
      operatingCarrier: "tp",
      stops: 1,
      seatsObserved: 2,
      qualifiers: ["club_discount", "points_plus_cash"],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.operatingCarrier).toBe("TP");
  });
});

describe("validateCommunityReportPlausibility", () => {
  it("rejeita programa desconhecido e milhas implausíveis para a cabine", () => {
    const codes = validateCommunityReportPlausibility({ ...baseInput, program: "nao_existe", miles: 700_000 }, NOW).map(
      (i) => i.code,
    );
    expect(codes).toContain("UNKNOWN_PROGRAM");
    expect(codes).toContain("MILES_OUT_OF_RANGE");
  });

  it("aceita valores premium altos em executiva", () => {
    expect(validateCommunityReportPlausibility({ ...baseInput, cabin: "business", miles: 900_000 }, NOW)).toEqual([]);
  });
});

describe("decaimento exponencial", () => {
  it("usa meia-vida 12h na econômica e 4h na premium, expirando em 48h/24h", () => {
    const eco = stored({ reportedAt: new Date(NOW.getTime() - 12 * HOUR).toISOString() });
    expect(communityReportWeight(eco, NOW)).toBeCloseTo(0.5, 6);
    const biz = stored({ cabin: "business", reportedAt: new Date(NOW.getTime() - 4 * HOUR).toISOString() });
    expect(communityReportWeight(biz, NOW)).toBeCloseTo(0.5, 6);
    const bizOld = stored({ cabin: "business", reportedAt: new Date(NOW.getTime() - 24 * HOUR).toISOString() });
    expect(communityReportWeight(bizOld, NOW)).toBe(0);
    const ecoOld = stored({ reportedAt: new Date(NOW.getTime() - 48 * HOUR).toISOString() });
    expect(communityReportWeight(ecoOld, NOW)).toBe(0);
    const halfReliable = stored({ reliability: 0.5, reportedAt: NOW.toISOString() });
    expect(communityReportWeight(halfReliable, NOW)).toBeCloseTo(0.5, 6);
  });
});

describe("aggregateCommunityReports", () => {
  it("corrobora com 3 relatos independentes coerentes (±15% da mediana)", () => {
    const items = aggregateCommunityReports(
      [stored({ miles: 58_000 }), stored({ miles: 60_000 }), stored({ miles: 63_000 })],
      NOW,
      { cashBaselineBrl: 4_000 },
    );
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(awardOfferV2Schema.safeParse(item).success).toBe(true);
    expect(item.evidence).toMatchObject({ level: "community_report", reportCount: 3, corroborated: true, seatGuaranteed: false });
    expect(item.miles).toBe(60_000);
    expect(item.milesRange).toEqual({ min: 58_000, max: 63_000 });
    expect(item.cpmReference.verdict).toBeNull();
    expect(item.cpmReference.impliedCpmBrl).toBeCloseTo((4_000 - 350) / 60, 2);
    expect(item.warnings).toContain("COMMUNITY_REPORT_UNVERIFIED");
    expect(item.warnings).not.toContain("COMMUNITY_REPORT_NOT_CORROBORATED");
  });

  it("não corrobora com outlier fora de ±15% e o marca", () => {
    const items = aggregateCommunityReports(
      [stored({ miles: 60_000 }), stored({ miles: 61_000 }), stored({ miles: 150_000 })],
      NOW,
    );
    const item = items[0]!;
    expect(item.evidence).toMatchObject({ reportCount: 3, corroborated: false });
    expect(item.warnings).toContain("COMMUNITY_REPORT_OUTLIERS_IGNORED");
    expect(item.milesRange).toEqual({ min: 60_000, max: 61_000 });
  });

  it("deduplica relatos do mesmo colaborador sem inflar reportCount", () => {
    const reporterHash = "a".repeat(64);
    const items = aggregateCommunityReports(
      [
        stored({ reporterHash, miles: 50_000, reportedAt: new Date(NOW.getTime() - 3 * HOUR).toISOString() }),
        stored({ reporterHash, miles: 60_000, reportedAt: new Date(NOW.getTime() - HOUR).toISOString() }),
        stored({ reporterHash, miles: 61_000, reportedAt: new Date(NOW.getTime() - 2 * HOUR).toISOString() }),
      ],
      NOW,
    );
    expect(items[0]!.evidence).toMatchObject({ reportCount: 1, corroborated: false });
    expect(items[0]!.miles).toBe(60_000);
  });

  it("ignora relatos expirados e separa slots por programa/cabine", () => {
    const items = aggregateCommunityReports(
      [
        stored({ expiresAt: new Date(NOW.getTime() - 1).toISOString() }),
        stored({ program: "aeroplan", cabin: "business", miles: 70_000, expiresAt: new Date(NOW.getTime() + 20 * HOUR).toISOString() }),
        stored({ program: "smiles" }),
      ],
      NOW,
    );
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.program).sort()).toEqual(["aeroplan", "smiles"]);
    for (const item of items) expect(awardOfferV2Schema.safeParse(item).success).toBe(true);
  });

  it("pondera a mediana pelo frescor (relato recente domina)", () => {
    const items = aggregateCommunityReports(
      [
        stored({ cabin: "business", program: "aeroplan", miles: 70_000, reportedAt: NOW.toISOString() }),
        stored({ cabin: "business", program: "aeroplan", miles: 75_000, reportedAt: new Date(NOW.getTime() - 20 * HOUR).toISOString() }),
      ],
      NOW,
      { corroborationTolerance: 0.15 },
    );
    expect(items[0]!.miles).toBe(70_000);
  });

  it("inclui transferPaths e respeita bankFilter", () => {
    const [item] = aggregateCommunityReports([stored()], NOW);
    expect(Array.isArray(item!.transferPaths)).toBe(true);
    expect(aggregateCommunityReports([stored()], NOW, { bankFilter: "banco_inexistente" })).toEqual([]);
  });
});

describe("submitCommunityReport + deleteCommunityReport", () => {
  it("persiste somente hashes, deduplica por colaborador e exclui com comprovante", async () => {
    const store = new MemoryCommunityReportsStore();
    const ctx = { store, secret: SECRET, now: NOW, clientFingerprint: "203.0.113.7" };
    const first = await submitCommunityReport(baseInput, ctx);
    expect(first.deduplicated).toBe(false);
    expect(first.receiptToken.length).toBeGreaterThanOrEqual(32);
    expect(JSON.stringify(first.report)).not.toContain("203.0.113.7");

    const [persisted] = await store.listActive({ origin: "GRU", destination: "LIS" }, NOW);
    expect(persisted!.receiptHash).toBe(hashReceiptToken(first.receiptToken));
    expect(persisted!.receiptHash).not.toBe(first.receiptToken);
    expect(persisted!.reporterHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(persisted)).not.toContain("203.0.113.7");

    const second = await submitCommunityReport({ ...baseInput, miles: 62_000 }, ctx);
    expect(second.deduplicated).toBe(true);
    expect(second.report.id).toBe(first.report.id);
    expect(store.size).toBe(1);

    // Comprovante antigo deixa de valer após atualização; o novo apaga.
    expect(await deleteCommunityReport(first.report.id, first.receiptToken, store)).toBe("unauthorized");
    expect(await deleteCommunityReport(second.report.id, second.receiptToken, store)).toBe("deleted");
    expect(await deleteCommunityReport(second.report.id, second.receiptToken, store)).toBe("not_found");
    expect(store.size).toBe(0);
  });

  it("recalcula agregados após exclusão LGPD", async () => {
    const store = new MemoryCommunityReportsStore();
    const receipts: Array<{ id: string; token: string }> = [];
    for (const ip of ["198.51.100.1", "198.51.100.2", "198.51.100.3"]) {
      const r = await submitCommunityReport(baseInput, { store, secret: SECRET, now: NOW, clientFingerprint: ip });
      receipts.push({ id: r.report.id, token: r.receiptToken });
    }
    let agg = await listCommunityAggregates({ origin: "GRU", destination: "LIS" }, { store, now: NOW });
    expect(agg.items[0]!.evidence).toMatchObject({ reportCount: 3, corroborated: true });
    await deleteCommunityReport(receipts[0]!.id, receipts[0]!.token, store);
    agg = await listCommunityAggregates({ origin: "GRU", destination: "LIS" }, { store, now: NOW });
    expect(agg.activeReportCount).toBe(2);
    expect(agg.items[0]!.evidence).toMatchObject({ reportCount: 2, corroborated: false });
  });

  it("Idempotency-Key devolve o mesmo relato e comprovante (replay)", async () => {
    const store = new MemoryCommunityReportsStore();
    const ctx = { store, secret: SECRET, now: NOW, clientFingerprint: "203.0.113.9", idempotencyKey: "idem-key-0001" };
    const a = await submitCommunityReport(baseInput, ctx);
    const b = await submitCommunityReport(baseInput, ctx);
    expect(b.replayed).toBe(true);
    expect(b.report.id).toBe(a.report.id);
    expect(b.receiptToken).toBe(a.receiptToken);
    expect(store.size).toBe(1);
  });

  it("rejeita relato implausível com CommunityReportRejected", async () => {
    const store = new MemoryCommunityReportsStore();
    await expect(
      submitCommunityReport({ ...baseInput, program: "programa_fake" }, { store, secret: SECRET, now: NOW, clientFingerprint: "x" }),
    ).rejects.toBeInstanceOf(CommunityReportRejected);
  });

  it("HMAC do colaborador rotaciona entre janelas", () => {
    const a = computeReporterHash("203.0.113.7", SECRET, NOW);
    const b = computeReporterHash("203.0.113.7", SECRET, new Date(NOW.getTime() + 8 * 24 * HOUR));
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toBe(b);
    expect(computeReporterHash("203.0.113.7", SECRET, NOW)).toBe(a);
  });

  it("safeEqualHex compara em tempo constante e lida com tamanhos diferentes", () => {
    expect(safeEqualHex("abc", "abc")).toBe(true);
    expect(safeEqualHex("abc", "abd")).toBe(false);
    expect(safeEqualHex("abc", "abcd")).toBe(false);
  });
});

describe("PostgresCommunityReportsStore", () => {
  it("usa apenas SQL parametrizado", async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const row = {
      id: "00000000-0000-4000-8000-000000000001",
      origin_iata: "GRU",
      destination_iata: "LIS",
      depart_date: "2027-02-10",
      cabin: "economy",
      program: "smiles",
      miles: 60000,
      taxes_brl: 350,
      operating_carrier: null,
      stops: null,
      seats_observed: null,
      qualifiers: [],
      reliability: 1,
      reporter_hash: "a".repeat(64),
      receipt_hash: "b".repeat(64),
      idempotency_key_hash: null,
      reported_at: NOW,
      expires_at: new Date(NOW.getTime() + 48 * HOUR),
      deduplicated: false,
    };
    const pool = {
      query: async (text: string, values: unknown[]) => {
        calls.push({ text, values });
        return { rows: [row], rowCount: 1 };
      },
    };
    const store = new PostgresCommunityReportsStore(pool as never);
    const result = await store.upsert(stored({ id: row.id }));
    expect(result.report.reportedAt).toBe(NOW.toISOString());
    expect(result.report.departDate).toBe("2027-02-10");
    await store.listActive({ origin: "GRU", destination: "LIS", cabin: "economy" }, NOW);
    expect(await store.deleteById(row.id, "b".repeat(64))).toBe(true);
    for (const call of calls) {
      expect(call.text).toMatch(/\$1/);
      expect(call.text).not.toContain("GRU");
      expect(call.text).not.toContain("smiles");
    }
  });
});

describe("rotas /api/v2/awards/reports", () => {
  const futureDate = () => new Date(Date.now() + 30 * 24 * HOUR).toISOString().slice(0, 10);
  let store: MemoryCommunityReportsStore;

  beforeEach(() => {
    store = new MemoryCommunityReportsStore();
    setCommunityReportsStoreForTest(store);
    resetRateLimitsForTest();
  });
  afterEach(() => {
    setCommunityReportsStoreForTest(null);
    resetRateLimitsForTest();
  });

  const post = (body: unknown, ip: string, headers: Record<string, string> = {}) =>
    postReport(
      new Request("http://localhost/api/v2/awards/reports", {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": ip, ...headers },
        body: JSON.stringify(body),
      }),
    );

  it("POST cria (201), GET agrega e DELETE exige X-Report-Receipt", async () => {
    const body = { ...baseInput, departDate: futureDate() };
    const res = await post(body, "192.0.2.10");
    expect(res.status).toBe(201);
    const created = communityReportCreateResponseSchema.parse(await res.json());

    const list = await getReports(new Request("http://localhost/api/v2/awards/reports?origin=GRU&destination=LIS&cabin=economy"));
    expect(list.status).toBe(200);
    const listed = communityReportsListResponseSchema.parse(await list.json());
    expect(listed.activeReportCount).toBe(1);
    expect(listed.items[0]!.evidence.level).toBe("community_report");

    const ctx = { params: Promise.resolve({ id: created.report.id }) };
    const noReceipt = await deleteReport(
      new Request(`http://localhost/api/v2/awards/reports/${created.report.id}`, { method: "DELETE" }),
      ctx,
    );
    expect(noReceipt.status).toBe(401);
    const wrong = await deleteReport(
      new Request(`http://localhost/api/v2/awards/reports/${created.report.id}`, {
        method: "DELETE",
        headers: { "x-report-receipt": "x".repeat(43) },
      }),
      { params: Promise.resolve({ id: created.report.id }) },
    );
    expect(wrong.status).toBe(401);
    const ok = await deleteReport(
      new Request(`http://localhost/api/v2/awards/reports/${created.report.id}`, {
        method: "DELETE",
        headers: { "x-report-receipt": created.receiptToken },
      }),
      { params: Promise.resolve({ id: created.report.id }) },
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ version: "v2", deleted: true });
    const again = await deleteReport(
      new Request(`http://localhost/api/v2/awards/reports/${created.report.id}`, {
        method: "DELETE",
        headers: { "x-report-receipt": created.receiptToken },
      }),
      { params: Promise.resolve({ id: created.report.id }) },
    );
    expect(again.status).toBe(404);
  });

  it("POST rejeita PII/texto livre (400) e programa desconhecido (422)", async () => {
    expect((await post({ ...baseInput, departDate: futureDate(), cpf: "12345678900" }, "192.0.2.11")).status).toBe(400);
    expect((await post({ ...baseInput, departDate: futureDate(), program: "fake_prog" }, "192.0.2.11")).status).toBe(422);
  });

  it("POST com Idempotency-Key repetida devolve 200 com replay e 422 se payload mudar", async () => {
    const body = { ...baseInput, departDate: futureDate() };
    const a = await post(body, "192.0.2.12", { "idempotency-key": "idem-route-0001" });
    const b = await post(body, "192.0.2.12", { "idempotency-key": "idem-route-0001" });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    const bj = communityReportCreateResponseSchema.parse(await b.json());
    expect(bj.replayed).toBe(true);
    expect(store.size).toBe(1);

    const conflict = await post({ ...body, destination: "MIA" }, "192.0.2.12", { "idempotency-key": "idem-route-0001" });
    expect(conflict.status).toBe(422);
  });

  it("DELETE valida UUID", async () => {
    const res = await deleteReport(
      new Request("http://localhost/api/v2/awards/reports/nao-e-uuid", { method: "DELETE" }),
      { params: Promise.resolve({ id: "nao-e-uuid" }) },
    );
    expect(res.status).toBe(400);
  });

  it("POST aplica rate limit por IP", async () => {
    const body = { ...baseInput, departDate: futureDate() };
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await post(body, "192.0.2.99")).status;
    expect(last).toBe(429);
  });

  it("GET valida parâmetros", async () => {
    const res = await getReports(new Request("http://localhost/api/v2/awards/reports?origin=GRU&destination=GRU"));
    expect(res.status).toBe(400);
  });
});
