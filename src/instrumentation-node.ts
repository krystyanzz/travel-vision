import { startScheduler } from "./core/robots/scheduler";

export function startBackgroundCollection() {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.ROBOTS_IN_SERVER === "0") return;
  // Em serverless (Vercel), o processo não fica residente para loops em background.
  if (process.env.VERCEL && process.env.ROBOTS_IN_SERVER !== "1") return;
  startScheduler();
}
