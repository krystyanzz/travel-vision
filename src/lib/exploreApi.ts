import type { AlertRuleDTO, Cabin, ExploreResponse, ParsedAlertDraft, Verdict } from "@/core/contracts";

export interface ExploreFilters {
  origins: string[];
  destinations: string[];
  departFrom?: string;
  departTo?: string;
  cabin: Cabin | "";
  mode: "both" | "award" | "cash";
  programs: string[];
  minDealScore: number | null;
  verdict: Verdict | "";
  directOnly: boolean;
  userCpmCostBrl: number | null;
  /** Assentos mínimos confirmados por resgate (1..9). */
  minSeats?: number | null;
  /** Teto de milhas por trecho. */
  maxMiles?: number | null;
  limit?: number;
  cursor?: string | null;
  simulateError?: boolean;
}

export type ExploreFetchOutcome =
  | { ok: true; data: ExploreResponse }
  | { ok: false; code: string; message: string; status: number };

export function buildExploreSearchParams(filters: ExploreFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.departFrom) params.set("departFrom", filters.departFrom);
  if (filters.departTo) params.set("departTo", filters.departTo);
  if (filters.origins.length > 0) params.set("origins", filters.origins.join(","));
  if (filters.destinations.length > 0) params.set("destinations", filters.destinations.join(","));
  if (filters.cabin) params.set("cabin", filters.cabin);
  if (filters.mode !== "both") params.set("mode", filters.mode);
  if (filters.programs.length > 0) params.set("programs", filters.programs.join(","));
  if (filters.minDealScore !== null && filters.minDealScore > 0) {
    params.set("minDealScore", String(filters.minDealScore));
  }
  if (filters.verdict) params.set("verdict", filters.verdict);
  if (filters.directOnly) params.set("directOnly", "1");
  if (filters.minSeats != null && Number.isInteger(filters.minSeats) && filters.minSeats >= 1 && filters.minSeats <= 9) {
    params.set("minSeats", String(filters.minSeats));
  }
  if (filters.maxMiles != null && Number.isInteger(filters.maxMiles) && filters.maxMiles > 0) {
    params.set("maxMiles", String(filters.maxMiles));
  }
  if (filters.userCpmCostBrl !== null && filters.userCpmCostBrl > 0) {
    params.set("userCpmCostBrl", filters.userCpmCostBrl.toFixed(2));
  }
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.cursor) params.set("cursor", filters.cursor);
  if (filters.simulateError) params.set("simulateError", "1");
  return params;
}

export async function fetchExplore(
  filters: ExploreFilters,
  signal?: AbortSignal,
): Promise<ExploreFetchOutcome> {
  const qs = buildExploreSearchParams(filters).toString();
  const url = qs ? `/api/explore?${qs}` : "/api/explore";
  try {
    const res = await fetch(url, { signal, cache: "no-store", credentials: "same-origin" });
    const body = (await res.json().catch(() => null)) as
      | ExploreResponse
      | { error?: { code?: string; message?: string } }
      | null;
    if (!res.ok || !body || !("items" in body)) {
      const errObj = body && "error" in body ? body.error : undefined;
      return {
        ok: false,
        code: errObj?.code ?? (res.status === 400 ? "VALIDATION_ERROR" : "PROVIDER_ERROR"),
        message: errObj?.message ?? "Não foi possível consultar as ofertas agora.",
        status: res.status,
      };
    }
    return { ok: true, data: body };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    return {
      ok: false,
      code: "PROVIDER_ERROR",
      message: "Falha de rede ao consultar /api/explore. Verifique sua conexão e tente novamente.",
      status: 0,
    };
  }
}

export async function ensureOwnerSession(): Promise<{ ok: boolean; status: number; message?: string }> {
  try {
    const res = await fetch("/api/session", { method: "POST", credentials: "same-origin" });
    if (res.ok) return { ok: true, status: res.status };
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    return {
      ok: false,
      status: res.status,
      message: body?.error?.message ?? "Não foi possível iniciar uma sessão autenticada para alertas.",
    };
  } catch {
    return { ok: false, status: 0, message: "Erro de rede ao autenticar a sessão de alertas." };
  }
}

export type CreateAlertOutcome =
  | { ok: true; rule: AlertRuleDTO }
  | { ok: false; status: number; message: string };

export async function createExploreAlert(draft: ParsedAlertDraft): Promise<CreateAlertOutcome> {
  try {
    const res = await fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ draft }),
    });
    const body = (await res.json().catch(() => null)) as
      | AlertRuleDTO
      | { error?: { message?: string } }
      | null;
    if (!res.ok || !body || !("publicId" in body)) {
      if (res.status === 401) {
        return {
          ok: false,
          status: 401,
          message:
            "Sessão de usuário não autenticada. Configure SESSION_SECRET no servidor para criar alertas autenticados.",
        };
      }
      return {
        ok: false,
        status: res.status,
        message:
          (body && "error" in body ? body.error?.message : undefined) ??
          "Não foi possível criar o alerta agora.",
      };
    }
    return { ok: true, rule: body };
  } catch {
    return { ok: false, status: 0, message: "Erro de rede ao salvar a regra de alerta." };
  }
}

export type TelegramLinkOutcome =
  | { ok: true; deepLinkUrl: string; botUsername: string; expiresAt: string; mode: string }
  | { ok: false; status: number; message: string };

export async function requestTelegramLink(): Promise<TelegramLinkOutcome> {
  try {
    const res = await fetch("/api/telegram/link", {
      method: "POST",
      credentials: "same-origin",
    });
    const body = (await res.json().catch(() => null)) as
      | { deepLinkUrl: string; botUsername: string; expiresAt: string; mode: string }
      | { error?: { message?: string } }
      | null;
    if (res.ok && body && "deepLinkUrl" in body) {
      return { ok: true, ...body };
    }
    if (res.status === 401) {
      return {
        ok: false,
        status: 401,
        message: "Sessão não autenticada para gerar link assinado do Telegram.",
      };
    }
    return {
      ok: false,
      status: res.status,
      message:
        (body && "error" in body ? body.error?.message : undefined) ??
        "Configure TELEGRAM_BOT_TOKEN e TELEGRAM_BOT_USERNAME no servidor para gerar o link assinado de pareamento.",
    };
  } catch {
    return {
      ok: false,
      status: 0,
      message: "Não foi possível gerar o link do Telegram agora.",
    };
  }
}
