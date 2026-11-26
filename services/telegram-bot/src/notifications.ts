import { evaluateAlertsForSnapshots } from "../../../src/core/alerts/dedupe";
import type { MonitoringRepository, SnapshotRecord } from "../../../src/core/db/repository";
import { TelegramApiError, type Button, type TelegramClient } from "./client";
import { formatOffers, httpsUrl, offerLabel } from "./messages";
import type { BotStore } from "./store";

export class TelegramNotificationDispatcher {
  constructor(private readonly repo: MonitoringRepository, private readonly store: BotStore,
    private readonly client: TelegramClient, private readonly exploreUrl?: string, private readonly now = () => new Date()) {}

  async onSnapshotsUpserted(snapshots: SnapshotRecord[]) {
    const records = await evaluateAlertsForSnapshots(snapshots, this.repo, this.now());
    const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
    for (const record of records) {
      let delivered = false;
      try {
        const link = await this.repo.getTelegramLink(record.ownerId);
        const snapshot = byId.get(record.fareSnapshotId);
        if (link?.status === "linked" && link.id === record.telegramLinkId && link.chatId && snapshot) {
          const url = httpsUrl(snapshot.fare.deepLink) ?? this.exploreUrl;
          const buttons: Button[] = [
            url ? { text: "Ver oferta", style: "success", url }
              : { text: "Explorar saídas", style: "success", callback_data: "explore:" + snapshot.fare.origin },
            { text: "Ignorar", style: "danger", callback_data: "ignore" },
          ];
          const row = { label: offerLabel(snapshot.fare), miles: record.miles ?? undefined,
            taxesBrl: record.taxesBrl, cashBrl: record.cashBrl, cpmBrl: record.cpmBrl,
            score: record.dealScore, verdict: record.verdict };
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
      } catch {
        console.error("Falha na entrega de uma notificação do Telegram.");
      }
      try {
        await this.repo.markNotification(record.ownerId, record.id, delivered ? "sent" : "failed", this.now());
      } catch {
        console.error("Falha ao registrar a entrega de uma notificação do Telegram.");
      }
    }
  }
}
