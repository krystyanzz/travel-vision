import { expect, it } from "vitest";
import { notificationDecision, buildDedupeKey } from "./dedupe";

it("requires a material improvement during cooldown and respects the daily limit", () => {
  const now = new Date("2027-03-10T03:00:00Z");
  const previous = { createdAt: "2027-03-10T01:00:00Z", price: 1000, score: 70 };
  const policy = { now, cooldownSeconds: 86400, maxPerDay: 2, sentToday: 1, previous };
  expect(notificationDecision({ ...policy, price: 901, score: 79 })).toBe("suppress");
  expect(notificationDecision({ ...policy, price: 900, score: 70 })).toBe("price_drop");
  expect(notificationDecision({ ...policy, price: 990, score: 80 })).toBe("price_drop");
  expect(notificationDecision({ ...policy, price: 800, score: 90, sentToday: 2 })).toBe("suppress");
});

it("changes the dedupe key for a score-only improvement", () => {
  const input = { ruleId: "rule", routeId: "1", departDate: "2027-04-01", kind: "award",
    program: "smiles", cabin: "business", price: 10000, score: 70,
    now: new Date("2027-03-10T03:00:00Z"), cooldownSeconds: 86400 } as const;
  expect(buildDedupeKey(input)).toBe(buildDedupeKey(input));
  expect(buildDedupeKey(input)).not.toBe(buildDedupeKey({ ...input, score: 80 }));
});

it("accepts unreported award seats only for a one-seat alert", async () => {
  const { evaluateAlertsForSnapshots } = await import("./dedupe");
  const { MemoryMonitoringRepository } = await import("../db/memoryRepo");
  const { MonitoringWorker } = await import("../scheduler/worker");
  const { MockFlightProvider } = await import("../providers/mock/mockFlightProvider");
  const { parsedAlertDraftSchema } = await import("../contracts");
  const repo = new MemoryMonitoringRepository();
  const now = new Date("2027-03-10T03:00:00Z");
  const owner = "01234567-1234-4321-8123-123456789abc";
  const draft = parsedAlertDraftSchema.parse({ name: "Lisboa", originIatas: ["GRU"], destinationIatas: ["LIS"],
    departFrom: "2027-03-10", departTo: "2027-03-10", mode: "award", minDealScore: 0 });
  const oneSeat = await repo.createAlert(owner, draft, now);
  await repo.createAlert(owner, { ...draft, minSeats: 2 }, now);
  await repo.linkTelegram(owner, { chatId: "123", consentAcceptedAt: now.toISOString() });
  await new MonitoringWorker(repo, new MockFlightProvider({}, () => now), { now: () => now }).runOnce();
  const [route] = await repo.routeStates({});
  const rows = (await repo.routeSnapshots(route.id)).filter(row => row.fare.kind === "award")
    .map(row => ({ ...row, fare: { ...row.fare, seatsAvailable: undefined } }));
  const { evaluateOffer } = await import("./dedupe");
  const sample = rows[0];
  if (sample.fare.kind !== "award") throw new Error();
  for (const program of ["iberia", "british_airways", "qatar", "avios", "smiles"]) {
    const result = evaluateOffer({ ...oneSeat, programs: ["avios"] },
      { ...sample, fare: { ...sample.fare, program } }, {}, now);
    expect(Boolean(result)).toBe(program !== "smiles");
  }
  const notifications = await evaluateAlertsForSnapshots(rows, repo, now);
  expect(notifications.length).toBeGreaterThan(0);
  expect(notifications.every(record => record.alertRuleId === oneSeat.id)).toBe(true);
});
