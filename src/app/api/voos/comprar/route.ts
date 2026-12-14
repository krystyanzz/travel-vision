import { NextResponse } from "next/server";
import { checkRateLimit, clientIpFromRequest } from "@/core/http/rateLimit";
import { resolveSerpBookingOptions } from "@/core/robots/robots/serpapiGoogle";
import {
  isLikelySerpBookingToken,
  pickBestBookingOption,
  renderAutoSubmitCheckoutHtml,
  renderBookingFallback,
} from "@/core/search/bookingCheckout";
import { resolveOutboundBookingUrl } from "@/core/search/affiliateLinks";
import { SALES_WINDOW_MESSAGE, isBookableCivilDate } from "@/core/search/query";
import type { Cabin } from "@/core/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const IATA = /^[A-Z]{3}$/;
const CARRIER = /^[A-Z0-9]{2}$/;
const CABINS = new Set<Cabin>(["economy", "premium_economy", "business", "first"]);

const reasons = {
  QUOTA: "O limite de consultas foi atingido.",
  UNAVAILABLE: "A compra direta está indisponível no momento.",
  PROVIDER_ERROR: "O parceiro não conseguiu confirmar a tarifa.",
  NO_RESULTS: "A oferta não está mais disponível para compra direta.",
  INVALID: "O link de compra é inválido ou expirou.",
};

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const origin = (sp.get("de") ?? "").trim().toUpperCase();
  const destination = (sp.get("para") ?? "").trim().toUpperCase();
  const departDate = (sp.get("ida") ?? "").trim();
  const returnDateRaw = (sp.get("volta") ?? "").trim();
  const carrierRaw = (sp.get("cia") ?? "").trim().toUpperCase();
  const cabinRaw = (sp.get("cabine") ?? "economy").trim().toLowerCase();
  const bookingToken = (sp.get("token") ?? "").trim();

  if (!IATA.test(origin) || !IATA.test(destination) || origin === destination || !CABINS.has(cabinRaw as Cabin)) {
    return NextResponse.json({ error: "Parâmetros de compra inválidos." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  if (!isBookableCivilDate(departDate) || (returnDateRaw && !isBookableCivilDate(returnDateRaw))) {
    return NextResponse.json({ error: SALES_WINDOW_MESSAGE }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  if (returnDateRaw && returnDateRaw < departDate) {
    return NextResponse.json({ error: "Data de volta inválida." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const returnDate = returnDateRaw || null;
  const carrier = CARRIER.test(carrierRaw) ? carrierRaw : null;
  const cabin = cabinRaw as Cabin;

  // Mesma prioridade brasileira (cia direta → Decolar → Skyscanner BR); wrapper de afiliado só se configurado
  // no servidor (variáveis sem `NEXT_PUBLIC_`) e validado como HTTPS estrito.
  const fallback = resolveOutboundBookingUrl(
    { origin, destination, departDate, returnDate, carrier, cabin },
    {
      SKYSCANNER_AFFILIATE_BASE_URL: process.env.SKYSCANNER_AFFILIATE_BASE_URL,
      DECOLAR_AFFILIATE_BASE_URL: process.env.DECOLAR_AFFILIATE_BASE_URL,
    },
  );

  let failure: keyof typeof reasons = "INVALID";
  if (isLikelySerpBookingToken(bookingToken)) {
    const rl = checkRateLimit(`comprar:${clientIpFromRequest(req)}`, { maxRequests: 15, windowMs: 60_000 });
    failure = "QUOTA";
    if (rl.allowed) {
      const result = await resolveSerpBookingOptions({
        bookingToken,
        origin,
        destination,
        departDate,
        returnDate,
      });
      failure = result.status === "OK" ? "NO_RESULTS" : result.status;
      const selected = result.status === "OK" && pickBestBookingOption(result.options, { roundTrip: Boolean(returnDate) });
      if (selected) {
        if (selected.postData) {
          const html = renderAutoSubmitCheckoutHtml({
            targetUrl: selected.url,
            postData: selected.postData,
            sellerName: selected.bookWith,
            fallbackUrl: fallback.url,
          });
          return new NextResponse(html, {
            status: 200,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer",
            },
          });
        }
        return NextResponse.redirect(selected.url, {
          status: 302,
          headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
        });
      }
    }
  }

  if (sp.has("token")) {
    return new NextResponse(renderBookingFallback(fallback.url, reasons[failure]), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer", "X-TV-Booking": failure },
    });
  }
  return NextResponse.redirect(fallback.url, {
    status: 302,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
