import { describe, expect, it } from "vitest";
import { MemoryMonitoringRepository } from "../../../src/core/db/memoryRepo";
import type { MonitoringRepository } from "../../../src/core/db/repository";
import { isMemoryBotRepository, MemoryBotStore } from "./store";

describe("isMemoryBotRepository (cross-module / HMR safety)", () => {
  it("accepts a structurally compatible memory repository from another module load", async () => {
    const original = new MemoryMonitoringRepository();
    // Simula instância criada em outra carga de módulo (prototype diferente → `instanceof` falha).
    const crossModuleRepo = Object.assign(Object.create(null), {
      getTelegramLink: original.getTelegramLink.bind(original),
      linkTelegram: original.linkTelegram.bind(original),
      unlinkTelegram: original.unlinkTelegram.bind(original),
      findTelegramChat: original.findTelegramChat.bind(original),
      revokeTelegram: original.revokeTelegram.bind(original),
    }) as unknown as MonitoringRepository;

    expect(crossModuleRepo instanceof MemoryMonitoringRepository).toBe(false);
    expect(isMemoryBotRepository(crossModuleRepo)).toBe(true);
    if (!isMemoryBotRepository(crossModuleRepo)) return;

    const store = new MemoryBotStore(crossModuleRepo);
    const now = new Date("2027-01-10T12:00:00Z");
    await store.issue("owner-1", "hash-1", new Date(now.getTime() + 60_000));
    expect(await store.pairingOwner("hash-1", now)).toBe("owner-1");
    expect(await store.accept("owner-1", "chat-1", now, "hash-1")).toBe(true);
    expect(await store.findChat("chat-1")).toMatchObject({ ownerId: "owner-1", chatId: "chat-1", status: "linked" });
  });

  it("rejects repositories without memory-specific Telegram methods", () => {
    const nonMemory = {} as MonitoringRepository;
    expect(isMemoryBotRepository(nonMemory)).toBe(false);
  });
});
