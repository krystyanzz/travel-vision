import { evaluateAlertsForSnapshots } from "../../../src/core/alerts/dedupe";
import type { MonitoringRepository, NotificationRecord, SnapshotRecord } from "../../../src/core/db/repository";
import { TelegramApiError, type Button, type TelegramClient } from "./client";
import { formatOffers, httpsUrl, offerLabel } from "./messages";
import type { BotStore } from "./store";

export class TelegramNotificationDispatcher {
  constructor(private readonly repo: MonitoringRepository, private readonly store: BotStore,
    private readonly client: TelegramClient, private readonly exploreUrl?: string, private readonly now = () => new Date()) {}

  async onSnapshotsUpserted(snapshots: SnapshotRecord[]) {
    const records = await evaluateAlertsForSnapshots(snapshots, this.repo, this.now());
    const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
    for (const record of records) await this.deliver(record, byId.get(record.fareSnapshotId));
  }

  /** Avalia snapshots recentes gravados no banco (inclusive por outras instâncias serverless) sem depender de memória. */
  async evaluateRecentSnapshots(since: Date, limit = 200): Promise<number> {
    if (!this.repo.recentSnapshotsForActiveAlerts) return 0;
    const snapshots = await this.repo.recentSnapshotsForActiveAlerts(since, this.now(), limit);
    if (!snapshots.length) return 0;
    await this.onSnapshotsUpserted(snapshots);
    return snapshots.length;
  }

  async retryPending() {
    // Claim each item immediately before delivery so waiting behind other sends cannot expire its lease.
    for (let count = 0; count < 10; count++) {
      const [job] = await this.repo.claimNotificationRetries(this.now(), 1);
      if (!job) return;
      await this.deliver(job.record, job.snapshot);
    }
  }

  private async deliver(record: NotificationRecord, snapshot: SnapshotRecord | undefined) {
    let retryAt: Date | undefined;
    let delivered = false;
    try {
      const link = await this.repo.getTelegramLink(record.ownerId);
      if (link?.status === "linked" && link.id === record.telegramLinkId && link.chatId && snapshot) {
        const url = httpsUrl(snapshot.fare.deepLink) ?? this.exploreUrl;
        const ownerAlerts = await this.repo.listAlerts(record.ownerId, 20).catch(() => ({ items: [], nextCursor: null }));
        const rulePublicId = ownerAlerts.items.find(rule => rule.id === record.alertRuleId)?.publicId;
        const buttons: Button[] = [
          url ? { text: "Ver oferta", style: "success", url }
            : { text: "Explorar saídas", style: "success", callback_data: "explore:" + snapshot.fare.origin },
          rulePublicId
            ? { text: "Pausar esta rota", style: "danger", callback_data: "pause:" + rulePublicId }
            : { text: "Ignorar", style: "danger", callback_data: "ignore" },
        ];
        const row = { label: offerLabel(snapshot.fare), miles: record.miles ?? undefined,
          taxesBrl: record.taxesBrl, cashBrl: record.cashBrl, cpmBrl: record.cpmBrl,
          score: record.dealScore, verdict: record.verdict, availability: snapshot.fare.availability };
        const title = record.reason === "price_drop" ? "Oferta melhorou" : "Oferta encontrada para seu alerta";
        try {
          await this.client.sendCard(link.chatId, formatOffers(title, [row], buttons,
            snapshot.fare.isSynthetic ? "Dados de demonstração." : undefined));
          delivered = true;
        } catch (error) {
          if (!(error instanceof TelegramApiError) || error.status !== 403) throw error;
          await this.store.revoke(link);
        }
      }
    } catch (error) {
      if (error instanceof TelegramApiError && (error.status === 429 || error.status >= 500)) {
        retryAt = new Date(this.now().getTime() + Math.max(30 * 2 ** (record.attempt - 1), error.retryAfter ?? 0) * 1000);
      }
      console.error("Falha na entrega de uma notificação do Telegram.");
    }
    try {
      await this.repo.markNotification(record.ownerId, record.id, delivered ? "sent" : "failed", this.now(), { attempt: record.attempt, retryAt });
    } catch {
      console.error("Falha ao registrar a entrega de uma notificação do Telegram.");
    }
  }
}
