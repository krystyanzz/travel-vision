import { resolveOriginFromHeaders } from "@/core/geo/originFromHeaders";

export const dynamic = "force-dynamic";

/**
 * Sugere silenciosamente o aeroporto de saída brasileiro mais próximo usando apenas
 * os cabeçalhos de geolocalização aproximada da borda (Vercel), sem pedir permissão
 * ao navegador e sem armazenar IP.
 */
export async function GET(request: Request) {
  const result = resolveOriginFromHeaders(request.headers);
  return Response.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
