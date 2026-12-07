import { describe, expect, it } from "vitest";
import { homeCopy } from "./homeCopy";

describe("homeCopy honesty alignment (P1)", () => {
  it("promises real cash prices + miles break-even (never live miles search) when awardLive is false", () => {
    const copy = homeCopy(false);
    expect(copy.desktopLead).toContain("dinheiro");
    expect(copy.desktopLead).toContain("ponto de equilíbrio");
    expect(copy.mobileLead).not.toMatch(/buscamos.*em milhas/i);
    expect(copy.mobileLead).toContain("dinheiro");
    expect(copy.mobileTelegramExample).toContain("R$");
    expect(copy.mobileTelegramExample).not.toContain("milhas");
  });

  it("upgrades automatically to live cash + miles copy when awardLive is true", () => {
    const copy = homeCopy(true);
    expect(copy.desktopLead).toContain("resgates em milhas");
    expect(copy.mobileLead).toContain("em dinheiro e em milhas");
    expect(copy.mobileTelegramExample).toContain("milhas");
  });
});
