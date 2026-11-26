import { createHash, timingSafeEqual } from "node:crypto";
import { newOwnerSession, sessionFor } from "./core/db/ownerSession";
import { NextResponse, type NextRequest } from "next/server";

// Área administrativa (/admin): acompanhamento técnico de robôs, fontes, cotas e erros.
// Protegida por senha (HTTP Basic) definida em ADMIN_PASSWORD. Sem senha configurada,
// só abre em desenvolvimento local; em produção responde 404.

const digest = (value: string) => createHash("sha256").update(value).digest();

export function middleware(req: NextRequest) {
  if (/^\/explorar\/?$/.test(req.nextUrl.pathname)) {
    const response = NextResponse.next();
    if (req.method === "GET" && !sessionFor(req)) {
      const session = newOwnerSession();
      if (session) {
        response.headers.append("Set-Cookie", session.cookie);
        response.headers.set("Cache-Control", "private, no-store");
      }
    }
    return response;
  }
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    return process.env.NODE_ENV === "development" ? NextResponse.next() : new NextResponse("Não encontrado", { status: 404 });
  }
  const header = req.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0)));
      const separator = decoded.indexOf(":");
      if (separator >= 0) {
        const userMatches = timingSafeEqual(digest(decoded.slice(0, separator)), digest(process.env.ADMIN_USER ?? "admin"));
        const passwordMatches = timingSafeEqual(digest(decoded.slice(separator + 1)), digest(password));
        if (userMatches && passwordMatches) return NextResponse.next();
      }
    } catch {
      // Malformed credentials follow the standard challenge below.
    }
  }
  return new NextResponse("Acesso restrito", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Travel Vision admin", charset="UTF-8"' } });
}

export const config = { runtime: "nodejs", matcher: ["/explorar", "/admin/:path*", "/api/v2/admin/:path*"] };
