import { NextResponse } from "next/server";
import { LOCATION_GROUPS } from "@/core/api-v1/regions";
import { monitoringRuntime } from "@/core/db/runtime";
import { v1ErrorResponse } from "../http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const runtime = await monitoringRuntime();
    const routes = await runtime.repo.routeStates({});
    return NextResponse.json(
      {
        version: "v1",
        status: "ok",
        database: process.env.DATABASE_URL ? "postgresql" : "memory",
        capabilities: runtime.capabilities,
        monitoredRoutes: routes.length,
        supportedRegions: Object.keys(LOCATION_GROUPS),
        endpoints: [
          "GET /api/v1/health",
          "GET /api/v1/availability",
          "GET /api/v1/calendar",
          "GET /api/v1/routes",
        ],
        generatedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return v1ErrorResponse(error);
  }
}
