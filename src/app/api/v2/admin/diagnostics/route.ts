import { handleAdminDiagnostics } from "./handler";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return handleAdminDiagnostics(req);
}
