import { NextResponse } from "next/server";
import { collectBackendDiagnostics, type DiagnosticsOptions } from "@/core/db/diagnostics";
import { verifyAdminBasicAuth } from "@/core/http/adminAuth";

export async function handleAdminDiagnostics(
  req: Request,
  options: DiagnosticsOptions = {},
): Promise<Response> {
  const denied = verifyAdminBasicAuth(req, options.env);
  if (denied) return denied;

  const url = new URL(req.url);
  const checkWebhook = url.searchParams.get("webhook") === "1";
  const payload = await collectBackendDiagnostics({ ...options, checkWebhook });
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}
