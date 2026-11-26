import { epochSeconds, matchesSignature, newOwnerSession, ownerIdSchema, sessionFor } from "../../../core/db/ownerSession";
import type { ErrorResponse } from "../../../core/contracts";
import { monitoringRuntime, MonitoringUnavailable } from "../../../core/db/runtime";
import { AlertLimitExceeded, type MonitoringRepository } from "../../../core/db/repository";
import { mocksAllowed } from "../../../core/providers/mock/mockFlightProvider";
import { providerMode } from "../../../core/providers/registry";

const localOwner = "00000000-0000-4000-8000-000000000001";
export { ownerIdSchema };

export function alertError(code: ErrorResponse["error"]["code"], message: string, status: number) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status, headers: { "Cache-Control": "no-store" } });
}

export const alertJson = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const configured = process.env.APP_BASE_URL;
  const expected = new URL(configured || request.url).origin;
  return origin ? origin === expected : site === "same-origin";
}

function ownerFor(request: Request, bootstrap: boolean): { ownerId: string; cookie?: string } | null {
  const env = process.env;
  const ownerHeader = request.headers.get("x-owner-id");
  const signature = request.headers.get("x-owner-signature");
  const timestamp = request.headers.get("x-owner-timestamp");
  const local = providerMode(env) === "mock" && mocksAllowed(env) && env.NODE_ENV !== "production" && !env.DATABASE_URL;
  if (ownerHeader !== null || signature !== null || timestamp !== null) {
    const owner = ownerIdSchema.safeParse(ownerHeader);
    if (!owner.success) return null;
    if (local && !env.SESSION_SECRET && signature === null && timestamp === null) return { ownerId: owner.data };
    const secret = env.MONITORING_OWNER_HEADER_SECRET;
    if (timestamp !== null && (!/^\d{1,12}$/.test(timestamp) || Math.abs(epochSeconds() - Number(timestamp)) > 300)) return null;
    const payload = timestamp === null ? owner.data : owner.data + "." + timestamp;
    return secret && matchesSignature(payload, secret, signature ?? undefined) ? { ownerId: owner.data } : null;
  }
  const ownerId = sessionFor(request);
  if (ownerId) {
    const read = request.method === "GET" || request.method === "HEAD";
    return read || sameOrigin(request) ? { ownerId } : null;
  }
  if (bootstrap && sameOrigin(request) && env.SESSION_SECRET) return newOwnerSession();
  return local && !env.SESSION_SECRET ? { ownerId: localOwner } : null;
}

export function issueSession(request: Request) {
  const owner = ownerFor(request, true);
  if (!owner) return alertError("UNAUTHORIZED", "Identidade do usuário necessária.", 401);
  const response = alertJson({ ok: true });
  const cookie = owner.cookie ?? (sameOrigin(request) ? newOwnerSession(owner.ownerId)?.cookie : undefined);
  if (cookie) response.headers.append("Set-Cookie", cookie);
  return response;
}

export async function forOwner(request: Request,
  action: (repo: MonitoringRepository, ownerId: string, wake: () => void) => Promise<Response>) {
  try {
    const path = new URL(request.url).pathname;
    const owner = ownerFor(request, path === "/api/alerts" || path === "/api/telegram/link");
    if (!owner) return alertError("UNAUTHORIZED", "Identidade do usuário necessária.", 401);
    const { repo, wake } = await monitoringRuntime();
    const response = await action(repo, owner.ownerId, wake);
    if (owner.cookie && response.ok) response.headers.append("Set-Cookie", owner.cookie);
    return response;
  } catch (error) {
    if (error instanceof AlertLimitExceeded) return alertError("VALIDATION_ERROR", error.message, 400);
    if (error instanceof MonitoringUnavailable) return alertError("PROVIDER_ERROR", error.message, 503);
    console.error("Falha ao acessar as regras de alerta.");
    return alertError("INTERNAL_ERROR", "Não foi possível acessar os alertas.", 500);
  }
}

export async function requestBody(request: Request): Promise<unknown> {
  try { return await request.json(); }
  catch { return null; }
}
