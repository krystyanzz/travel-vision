import { NextResponse } from "next/server";
import { v1AvailabilityQuerySchema } from "@/core/api-v1/contracts";
import { queryAvailability } from "@/core/api-v1/service";
import { monitoringRuntime } from "@/core/db/runtime";
import { authorizeV1Request, v1ErrorResponse, v1QueryObject, v1ValidationError } from "../http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authorizeV1Request(request);
  if (!auth.ok) return auth.response;

  const parsed = v1AvailabilityQuerySchema.safeParse(v1QueryObject(request.url));
  if (!parsed.success) return v1ValidationError(parsed.error.flatten());

  try {
    const runtime = await monitoringRuntime();
    const synthetic = runtime.synthetic && auth.client.allowSynthetic;
    const payload = await queryAvailability(runtime.repo, parsed.data, {
      synthetic,
      trackDemand: true,
      capabilities: runtime.capabilities,
    });
    return NextResponse.json(payload, { headers: auth.headers });
  } catch (error) {
    return v1ErrorResponse(error);
  }
}
