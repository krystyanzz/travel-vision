import { NextResponse } from "next/server";
import { resolveSerpBookingOptions } from "@/core/robots/robots/serpapiGoogle";
import { pickBestBookingOption, renderAutoSubmitCheckoutHtml } from "@/core/search/bookingCheckout";
import { resolveDirectPurchaseFallback } from "@/core/search/brazilBookingLinks";
import type { Cabin } from "@/core/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const IATA = /^[A-Z]{3}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CARRIER = /^[A-Z0-9]{2}$/;
const CABINS = new Set<Cabin>(["economy", "premium_economy", "business", "first"]);

/**
 * Resolve o link direto de compra de um voo específico via `booking_token` da SerpAPI
 * (levando direto ao checkout da companhia aérea) e cai automaticamente para o site direto
 * da companhia (ou Decolar / Skyscanner Brasil) quando o token expira ou a cota diária zera.
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const origin = (sp.get("de") ?? "").trim().toUpperCase();
  const destination = (sp.get("para") ?? "").trim().toUpperCase();
  const departDate = (sp.get("ida") ?? "").trim();
  const returnDateRaw = (sp.get("volta") ?? "").trim();
  const carrierRaw = (sp.get("cia") ?? "").trim().toUpperCase();
  const cabinRaw = (sp.get("cabine") ?? "economy").trim().toLowerCase();
  const bookingToken = (sp.get("token") ?? "").trim();

  if (!IATA.test(origin) || !IATA.test(destination) || !ISO_DATE.test(departDate)) {
    return NextResponse.redirect(new URL("/busca", req.url), 302);
  }

  const returnDate = ISO_DATE.test(returnDateRaw) ? returnDateRaw : null;
  const carrier = CARRIER.test(carrierRaw) ? carrierRaw : null;
  const cabin: Cabin = CABINS.has(cabinRaw as Cabin) ? (cabinRaw as Cabin) : "economy";

  const fallback = resolveDirectPurchaseFallback({
    origin,
    destination,
    departDate,
    returnDate,
    carrier,
    cabin,
  });

  if (bookingToken && bookingToken.length <= 2048) {
    const options = await resolveSerpBookingOptions({
      bookingToken,
      origin,
      destination,
      departDate,
      returnDate,
    });
    const selected = pickBestBookingOption(options);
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

  return NextResponse.redirect(fallback.url, {
    status: 302,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
