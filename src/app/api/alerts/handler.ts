import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ErrorResponse } from "../../../core/contracts";
import { monitoringRuntime, MonitoringUnavailable } from "../../../core/db/runtime";
import type { MonitoringRepository } from "../../../core/db/repository";
import { mocksAllowed } from "../../../core/providers/mock/mockFlightProvider";
import { providerMode } from "../../../core/providers/registry";

const localOwner = "00000000-0000-4000-8000-000000000001";
export const ownerIdSchema = z.uuid().transform(value => value.toLowerCase());

export function alertError(code: ErrorResponse["error"]["code"], message: string, status: number) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status, headers: { "Cache-Control": "no-store" } });
}

export const alertJson = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function ownerFor(request: Request): string | null {
  const raw = request.headers.get("x-owner-id");
  const owner = ownerIdSchema.safeParse(raw);
  const env = process.env;
  const local = providerMode(env) === "mock" && mocksAllowed(env) && env.NODE_ENV !== "production" && !env.DATABASE_URL;
  if (local) return raw === null ? localOwner : owner.success ? owner.data : null;
  const signature = request.headers.get("x-owner-signature");
  const secret = env.MONITORING_OWNER_HEADER_SECRET;
  if (!owner.success || !signature || !/^[a-f0-9]{64}$/i.test(signature) || !secret) return null;
  const expected = createHmac("sha256", secret).update(owner.data).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex")) ? owner.data : null;
}

export async function forOwner(request: Request,
  action: (repo: MonitoringRepository, ownerId: string, wake: () => void) => Promise<Response>) {
  try {
    const ownerId = ownerFor(request);
    if (!ownerId) return alertError("UNAUTHORIZED", "Identidade do usuário necessária.", 401);
    const { repo, wake } = await monitoringRuntime();
    return await action(repo, ownerId, wake);
  } catch (error) {
    if (error instanceof MonitoringUnavailable) return alertError("PROVIDER_ERROR", error.message, 503);
    console.error("Falha ao acessar as regras de alerta.");
    return alertError("INTERNAL_ERROR", "Não foi possível acessar os alertas.", 500);
  }
}

export async function requestBody(request: Request): Promise<unknown> {
  try { return await request.json(); }
  catch { return null; }
}
