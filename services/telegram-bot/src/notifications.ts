import { actionScope, signed } from "./callbacks";
import { evaluateAlertsForSnapshots, evaluateOffer } from "../../../src/core/alerts/dedupe";
import type { MonitoringRepository, NotificationRecord, SnapshotRecord } from "../../../src/core/db/repository";
import { TelegramApiError, type Button, type TelegramClient } from "./client";
import { formatOffers, offerUrl, offerLabel } from "./messages";
import type { BotStore } from "./store";

export class TelegramNotificationDispatcher {
  constructor(private readonly repo: MonitoringRepository, private readonly store: BotStore,
    private readonly client: TelegramClient, private readonly exploreUrl?: string, private readonly now = () => new Date()) {}

  async onSnapshotsUpserted(snapshots: SnapshotRecord[]) {
    const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
    await evaluateAlertsForSnapshots(snapshots, this.repo, this.now(),
      record => this.deliver(record, byId.get(record.fareSnapshotId)), this.now);
  }

  /** Avalia snapshots recentes gravados no banco (inclusive por outras instâncias serverless) sem depender de memória. */
  async evaluateRecentSnapshots(since: Date, limit = 200): Promise<number> {
    if (!this.repo.recentSnapshotsForActiveAlerts) return 0;
    const now = this.now();
    let count = 0;
    let cursor = "0";
    for (;;) {
      const page = await this.repo.recentSnapshotsForActiveAlerts(since, now, limit, cursor);
      if (!page.length) return count;
      await this.onSnapshotsUpserted(page);
      count += page.length;
      if (page.length < limit) return count;
      cursor = page[page.length - 1].id;
    }
  }

  async retryPending() {
    // Claim each item immediately before delivery so waiting behind other sends cannot expire its lease.
    for (let count = 0; count < 50; count++) {
      const [job] = await this.repo.claimNotificationRetries(this.now(), 1);
      if (!job) return;
      await this.deliver(job.record, job.snapshot);
    }
  }

  private async deliver(record: NotificationRecord, snapshot: SnapshotRecord | undefined) {
    let retryAt: Date | undefined;
    let status: "sent" | "failed" | "suppressed" = "suppressed";
    try {
      const link = await this.repo.getTelegramLink(record.ownerId);
      if (link?.status === "linked" && link.id === record.telegramLinkId && link.chatId && snapshot) {
        const rule = (await this.repo.matchingAlerts([snapshot])).find(item =>
          item.ownerId === record.ownerId && item.telegramLinkId === link.id && item.id === record.alertRuleId);
        const now = this.now();
        const fx = rule?.userCpmCostBrl != null ? await this.repo.latestFx(now, snapshot.fare.isSynthetic) : {};
        const current = rule && evaluateOffer(rule, snapshot, fx, now);
        if (!rule || !current || current.price !== record.price || current.taxesBrl !== record.taxesBrl
          || current.cashBrl !== record.cashBrl || current.verdict !== record.verdict || current.cpmBrl !== record.cpmBrl) {
          await this.repo.markNotification(record.ownerId, record.id, "suppressed", now, { attempt: record.attempt });
          return;
        }
        const url = offerUrl(snapshot.fare, this.exploreUrl);
        const rulePublicId = rule.publicId;
        const buttons: Button[] = [
          { text: snapshot.fare.kind === "cash" ? "Ver oferta" : "Abrir radar", style: "success", url },
          rulePublicId
            ? { text: "Pausar esta rota", style: "danger", callback_data: signed(this.client.signingKey, link.chatId, "pause:" + rulePublicId, actionScope(link.id, now)) }
            : { text: "Ignorar", style: "danger", callback_data: "ignore" },
        ];
        const row = { label: offerLabel(snapshot.fare), cabin: snapshot.fare.cabin,
          program: snapshot.fare.kind === "award" ? snapshot.fare.program : undefined, miles: record.miles ?? undefined,
          taxesBrl: record.taxesBrl, cashBrl: record.cashBrl, cpmBrl: record.cpmBrl,
          score: current.dealScore, verdict: record.verdict, availability: snapshot.fare.availability };
        const title = record.reason === "price_drop" ? "Oferta melhorou" : "Oferta encontrada para seu alerta";
        try {
          await this.client.sendCard(link.chatId, formatOffers(title, [row], buttons,
            snapshot.fare.isSynthetic ? "Dados de demonstração." : undefined));
          status = "sent";
        } catch (error) {
          if (!(error instanceof TelegramApiError) || error.status !== 403) throw error;
          status = "failed";
          await this.store.revoke(link);
        }
      }
    } catch (error) {
      status = "failed";
      if (!(error instanceof TelegramApiError) || error.status === 429 || error.status >= 500) {
        const delay = error instanceof TelegramApiError ? error.retryAfter ?? 0 : 0;
        retryAt = new Date(this.now().getTime() + Math.max(30 * 2 ** (record.attempt - 1), delay) * 1000);
      }
      console.error("Falha na entrega de uma notificação do Telegram.");
    }
    try {
      await this.repo.markNotification(record.ownerId, record.id, status, this.now(), { attempt: record.attempt, retryAt });
    } catch {
      console.error("Falha ao registrar a entrega de uma notificação do Telegram.");
    }
  }
}
