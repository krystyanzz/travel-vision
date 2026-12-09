import { z } from "zod";
import {
  CommunityReportsUnavailable,
  deleteCommunityReport,
  getCommunityReportsStore,
  hashRateLimitClient,
  RECEIPT_TOKEN_PATTERN,
} from "@/core/awards/community";
import type { ErrorResponse } from "@/core/contracts";
import type { CommunityReportDeleteResponse } from "@/core/contracts/communityReports";
import { checkRateLimitAsync, clientIpFromRequest } from "@/core/http/rateLimit";

export const dynamic = "force-dynamic";

const reportIdSchema = z.uuid();

function failure(code: ErrorResponse["error"]["code"], message: string, status: number, headers?: HeadersInit) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status, headers });
}

/** Exclusão LGPD imediata de um relato comunitário mediante o comprovante (`X-Report-Receipt`). */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const now = new Date();
  const rl = await checkRateLimitAsync(`awards-v2-reports-delete:${hashRateLimitClient(clientIpFromRequest(request))}`, {
    maxRequests: 20,
    windowMs: 60_000,
    nowMs: now.getTime(),
  });
  if (!rl.allowed) {
    return failure("RATE_LIMITED", "Muitas tentativas em sequência. Tente novamente em instantes.", 429, {
      "Retry-After": String(rl.retryAfterSec),
    });
  }

  const { id } = await context.params;
  const parsedId = reportIdSchema.safeParse(id);
  if (!parsedId.success) {
    return failure("VALIDATION_ERROR", "Identificador de relato inválido.", 400);
  }

  const receipt = request.headers.get("x-report-receipt")?.trim() ?? "";
  if (!RECEIPT_TOKEN_PATTERN.test(receipt)) {
    return failure("UNAUTHORIZED", "Comprovante do relato ausente ou inválido.", 401);
  }

  try {
    const outcome = await deleteCommunityReport(parsedId.data.toLowerCase(), receipt, getCommunityReportsStore());
    if (outcome === "not_found") return failure("NOT_FOUND", "Relato não encontrado ou já excluído.", 404);
    if (outcome === "unauthorized") return failure("UNAUTHORIZED", "Comprovante não confere com este relato.", 401);
    return Response.json({ version: "v2", deleted: true } satisfies CommunityReportDeleteResponse, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof CommunityReportsUnavailable) {
      return failure("PROVIDER_ERROR", error.message, 503);
    }
    console.error("Falha ao excluir relato em /api/v2/awards/reports/[id].");
    return failure("INTERNAL_ERROR", "Não foi possível excluir o relato.", 500);
  }
}
