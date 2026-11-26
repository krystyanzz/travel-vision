export function refreshPolicy(daysToDeparture: number, activeAlerts: number) {
  if (activeAlerts >= 3 || (activeAlerts >= 1 && daysToDeparture <= 14)) return { tier: 0, priority: 900, cash: 900, award: 900 };
  if (daysToDeparture <= 60 || activeAlerts > 0) return { tier: 1, priority: 650, cash: 3600, award: 1800 };
  if (daysToDeparture <= 180) return { tier: 2, priority: 350, cash: 21600, award: 10800 };
  return { tier: 3, priority: 100, cash: 86400, award: 43200 };
}

export function refreshDelay(base: number, status: "OK" | "NO_RESULTS" | "PROVIDER_ERROR", failures: number,
  retryAfterSec = 0, permanentlyUnavailable = false): number {
  if (status === "NO_RESULTS") return Math.max(base, 3600);
  if (status === "PROVIDER_ERROR") {
    return Math.max(base * Math.min(8, 2 ** failures), retryAfterSec, permanentlyUnavailable ? 86400 : 0);
  }
  return base;
}
