import { listTransferPromos } from "@/core/awards/promos";
import { transferPromosQuerySchema } from "@/core/contracts/promos";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const parsed = transferPromosQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) {
    return Response.json({ error: {
      code: "VALIDATION_ERROR", message: "Confira o banco, o programa e o filtro de referências históricas.",
    } }, { status: 400 });
  }
  return Response.json(listTransferPromos(parsed.data), {
    headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=1800" },
  });
}
