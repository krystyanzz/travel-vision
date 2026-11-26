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
