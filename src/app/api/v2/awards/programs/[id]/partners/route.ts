import { getProgramPartnersGraph } from "@/core/awards";
import { programSchema, type ErrorResponse } from "@/core/contracts";

export const dynamic = "force-dynamic";

function failure(code: ErrorResponse["error"]["code"], message: string, status: number) {
  return Response.json({ error: { code, message } } satisfies ErrorResponse, { status });
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = programSchema.safeParse(id);
  if (!parsed.success) {
    return failure("VALIDATION_ERROR", "Identificador de programa inválido.", 400);
  }

  const graph = getProgramPartnersGraph(parsed.data);
  if (!graph) {
    return failure("NOT_FOUND", `Programa '${parsed.data}' não encontrado no catálogo.`, 404);
  }

  return Response.json(graph, {
    headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" },
  });
}
