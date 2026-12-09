import { listAwardPrograms } from "@/core/awards";

export const dynamic = "force-static";

export async function GET() {
  return Response.json(
    {
      version: "v2",
      programs: listAwardPrograms(),
      endpoints: [
        "GET /api/v2/awards/search?origin=GRU&destination=LIS&cabin=economy",
        "GET /api/v2/awards/programs",
        "GET /api/v2/awards/programs/{id}/partners",
        "GET /api/v2/awards/promos",
        "GET /api/v2/awards/reports?origin=GRU&destination=LIS&cabin=economy",
        "POST /api/v2/awards/reports",
        "DELETE /api/v2/awards/reports/{id}",
      ],
      generatedAt: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400" } },
  );
}
