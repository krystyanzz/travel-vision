import { createHash } from "node:crypto";
import type { NormalizedFare } from "../contracts";

/**
 * Fingerprint determinístico único compartilhado entre MonitoringWorker e LiveSearchCoordinator
 * para evitar duplicação silenciosa da mesma oferta em `fare_snapshots`.
 */
export function offerFingerprint(fare: NormalizedFare): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        fare.providerId,
        fare.kind,
        fare.isSynthetic,
        fare.origin,
        fare.destination,
        fare.cabin,
        fare.departDate,
        fare.returnDate ?? "",
        fare.kind === "award" ? fare.program : "",
        fare.sourceKey,
      ]),
    )
    .digest("hex");
}
