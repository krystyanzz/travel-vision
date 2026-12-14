import type { CommunityReportCreateInput } from "../../../src/core/contracts/communityReports";
import type { SubmitCommunityReportResult } from "../../../src/core/awards/community";
import { TelegramState } from "./state";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ParsedAlertDraft } from "../../../src/core/contracts";
import type { MonitoringRepository, TelegramLink } from "../../../src/core/db/repository";
import type { MemoryMonitoringRepository } from "../../../src/core/db/memoryRepo";

export type MemoryBotRepository = Pick<
  MemoryMonitoringRepository,
  "getTelegramLink" | "linkTelegram" | "unlinkTelegram" | "findTelegramChat" | "revokeTelegram"
>;

/** Identifica estruturalmente o repositório em memória (resiste a múltiplas cargas de módulo / HMR). */
export function isMemoryBotRepository(repo: MonitoringRepository): repo is MonitoringRepository & MemoryBotRepository {
  const candidate = repo as Partial<MemoryBotRepository>;
  return typeof candidate.findTelegramChat === "function" && typeof candidate.revokeTelegram === "function";
}

export const consentWindow = 15 * 60_000;
export const startTokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export function pairingToken(now: Date) {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: tokenHash(token), expiresAt: new Date(now.getTime() + consentWindow) };
}

export type ChatLink = Pick<TelegramLink, "id" | "ownerId" | "status" | "chatId">;
export interface BotStore {
  state: TelegramState;
  cancelPairing(hash: string, now: Date): Promise<void>;
  onForget?: (chatId: string) => void;
  saveReport?(link: ChatLink, input: CommunityReportCreateInput, now: Date): Promise<SubmitCommunityReportResult>;
  eraseReports?: (chatId: string) => Promise<void>;
  issue(ownerId: string, hash: string, expiresAt: Date): Promise<void>;
  pairingOwner(hash: string, now: Date): Promise<string | null>;
  accept(ownerId: string, chatId: string, now: Date, hash?: string): Promise<boolean>;
  findChat(chatId: string): Promise<ChatLink | null>;
  revoke(link: ChatLink): Promise<void>;
  unlink(ownerId: string, chat?: ChatLink): Promise<boolean>;
  saveDraft(link: ChatLink, draft: ParsedAlertDraft, now: Date): Promise<string | null>;
  readDraft(link: ChatLink, id: string, now: Date): Promise<ParsedAlertDraft | null>;
  cancelDraft(link: ChatLink, id: string): Promise<boolean>;
}

export class MemoryBotStore implements BotStore {
  readonly state = new TelegramState();

  async cancelPairing(hash: string, now: Date) {
    const id = await this.pairingOwner(hash, now);
    if (id && this.pending.get(id)?.hash === hash) this.pending.delete(id);
  }

  onForget?: BotStore["onForget"];
  eraseReports?: BotStore["eraseReports"];
  private readonly pending = new Map<string, { hash: string; expiresAt: Date }>();
  private readonly drafts = new Map<string, { draft: ParsedAlertDraft; link: ChatLink; expiresAt: number }>();

  constructor(private readonly repo: MemoryBotRepository) {}

  async issue(ownerId: string, hash: string, expiresAt: Date) {
    for (const [id, entry] of this.pending) {
      if (entry.expiresAt.getTime() <= expiresAt.getTime() - consentWindow) this.pending.delete(id);
    }
    this.pending.set(ownerId, { hash, expiresAt });
  }

  async pairingOwner(hash: string, now: Date) {
    for (const [id, entry] of this.pending) if (entry.hash === hash && entry.expiresAt > now) return id;
    return null;
  }

  async accept(ownerId: string, chatId: string, now: Date, hash?: string) {
    const current = await this.repo.getTelegramLink(ownerId);
    const chat = this.repo.findTelegramChat(chatId);
    if ((chat && chat.ownerId !== ownerId)
      || (current?.chatId && current.chatId !== chatId)) return false;
    if (hash) {
      const pending = this.pending.get(ownerId);
      if (!pending || pending.hash !== hash || pending.expiresAt <= now) return false;
      this.pending.delete(ownerId);
    }
    await this.repo.linkTelegram(ownerId, { chatId, consentAcceptedAt: now.toISOString() });
    return true;
  }

  async findChat(chatId: string) { return this.repo.findTelegramChat(chatId); }

  async revoke(link: ChatLink) {
    if (link.chatId) this.repo.revokeTelegram(link.ownerId, link.id, link.chatId);
  }

  async unlink(ownerId: string, chat?: ChatLink) {
    const current = await this.repo.getTelegramLink(ownerId);
    if (chat && (!current || current.id !== chat.id || current.chatId !== chat.chatId || chat.ownerId !== ownerId)) return false;
    if (current?.chatId) {
      if (!this.eraseReports) {
        const { deleteCommunityReportsForClient, resolveCommunitySecret, getCommunityReportsStore } = await import("../../../src/core/awards/community");
        await deleteCommunityReportsForClient("telegram:" + current.chatId, resolveCommunitySecret(), getCommunityReportsStore(), new Date());
      } else await this.eraseReports(current.chatId);
      await this.state.forget(current.chatId);
      this.onForget?.(current.chatId);
    }
    if (current && (await this.repo.getTelegramLink(ownerId))?.id !== current.id) return false;
    const pending = this.pending.delete(ownerId);
    for (const [id, entry] of this.drafts) if (entry.link.ownerId === ownerId) this.drafts.delete(id);
    return await this.repo.unlinkTelegram(ownerId) || pending;
  }

  async saveDraft(link: ChatLink, draft: ParsedAlertDraft, now: Date) {
    if (!link.chatId) return null;
    const current = this.repo.findTelegramChat(link.chatId);
    if (current?.id !== link.id || current.status !== "linked") return null;
    for (const [id, entry] of this.drafts) if (entry.expiresAt <= now.getTime()) this.drafts.delete(id);
    const id = randomUUID();
    this.drafts.set(id, { draft, link, expiresAt: now.getTime() + consentWindow });
    return id;
  }

  async readDraft(link: ChatLink, id: string, now: Date) {
    const saved = this.drafts.get(id);
    if (saved?.link.id !== link.id || saved.expiresAt <= now.getTime()) return null;
    // Memory operations and alert insertion run in the same process.
    this.drafts.delete(id);
    return saved.draft;
  }

  async cancelDraft(link: ChatLink, id: string) {
    return this.drafts.get(id)?.link.id === link.id && this.drafts.delete(id);
  }
}
