import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Verificação HTTP Basic Auth com comparação em tempo constante para rotas administrativas.
 * Retorna `null` quando autorizado ou uma `Response` (404 sem senha em produção / 401 caso contrário).
 */
export function verifyAdminBasicAuth(
  req: Request,
  env: Record<string, string | undefined> = process.env,
): Response | null {
  const password = env.ADMIN_PASSWORD;
  if (!password) {
    return env.NODE_ENV === "development" ? null : new Response("Não encontrado", { status: 404 });
  }

  const header = req.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    try {
      const decoded = Buffer.from(encoded, "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator >= 0) {
        const expectedUser = env.ADMIN_USER ?? "admin";
        const userMatches = timingSafeEqual(digest(decoded.slice(0, separator)), digest(expectedUser));
        const passwordMatches = timingSafeEqual(digest(decoded.slice(separator + 1)), digest(password));
        if (userMatches && passwordMatches) return null;
      }
    } catch {
      // Credencial malformada segue para 401.
    }
  }

  return new Response("Acesso restrito", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Travel Vision admin", charset="UTF-8"' },
  });
}
