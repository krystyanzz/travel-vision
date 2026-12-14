import { bookingDestination } from "./bookingDomains";
import type { Cabin } from "../types";
import { FOREIGN_SELLER_PATTERNS } from "./brazilBookingLinks";

export interface SerpBookingRequest {
  url?: string;
  post_data?: string;
}

export interface SerpBookingOptionSide {
  book_with?: string;
  airline?: boolean;
  price?: number;
  booking_request?: SerpBookingRequest;
}

export interface SerpBookingOption {
  together?: SerpBookingOptionSide;
  departing?: SerpBookingOptionSide;
  returning?: SerpBookingOptionSide;
}

export interface SelectedCheckout {
  url: string;
  postData: string | null;
  bookWith: string;
  isAirline: boolean;
}

/** Monta a URL interna de checkout direto para uma oferta com `booking_token` da SerpAPI. */
export function buildDirectCheckoutPath(input: {
  bookingToken: string;
  origin: string;
  destination: string;
  departDate: string;
  returnDate?: string | null;
  carrier?: string | null;
  cabin?: Cabin | null;
}): string {
  const qs = new URLSearchParams({
    token: input.bookingToken,
    de: input.origin.trim().toUpperCase(),
    para: input.destination.trim().toUpperCase(),
    ida: input.departDate.slice(0, 10),
    cabine: input.cabin ?? "economy",
  });
  if (input.returnDate) qs.set("volta", input.returnDate.slice(0, 10));
  if (input.carrier && /^[A-Z0-9]{2}$/i.test(input.carrier.trim())) {
    qs.set("cia", input.carrier.trim().toUpperCase());
  }
  return `/api/voos/comprar?${qs.toString()}`;
}

/** Garante que o destino do checkout é uma URL HTTPS externa válida (nunca javascript:, data: ou host interno). */
export function isSafeCheckoutUrl(rawUrl: string | undefined): rawUrl is string {
  const destination = bookingDestination(rawUrl);
  return !!destination && (destination.seller !== "Google Voos" || destination.url.pathname === "/travel/clk/f");
}

/** Valida formato plausível de `booking_token` da SerpAPI antes de gastar cota externa. */
export function isLikelySerpBookingToken(token: string | undefined): token is string {
  if (!token) return false;
  const trimmed = token.trim();
  return trimmed.length >= 24 && trimmed.length <= 2048 && /^[A-Za-z0-9+/=_-]+$/.test(trimmed);
}

/**
 * Escolhe a melhor opção de compra devolvida pela SerpAPI para o voo selecionado:
 * 1) Direto na companhia aérea (`airline: true`, menor preço)
 * 2) Vendedor confiável (não está na lista de OTAs estrangeiras bloqueadas)
 * Em ida e volta (`roundTrip = true`), exige opção completa (`together`) para nunca abrir só a ida.
 */
export function pickBestBookingOption(
  options: SerpBookingOption[] | undefined,
  opts: { roundTrip?: boolean } = {},
): SelectedCheckout | null {
  if (!options?.length) return null;

  const candidates: (SelectedCheckout & { price: number })[] = [];
  for (const opt of options) {
    if (!opt) continue;
    const side = opts.roundTrip ? opt.together : (opt.together ?? opt.departing);
    if (!side?.booking_request || !isSafeCheckoutUrl(side.booking_request.url)) continue;
    if (side.booking_request.post_data != null && typeof side.booking_request.post_data !== "string") continue;
    const bookWith = typeof side.book_with === "string" && side.book_with.trim() || "Companhia aérea";
    const isAirline = Boolean(side.airline);
    const isBlockedForeignOta = !isAirline && FOREIGN_SELLER_PATTERNS.some((p) => p.test(bookWith));
    if (isBlockedForeignOta) continue;

    candidates.push({
      url: side.booking_request.url,
      postData: side.booking_request.post_data?.trim() || null,
      bookWith,
      isAirline,
      price: typeof side.price === "number" && Number.isFinite(side.price) ? side.price : Number.POSITIVE_INFINITY,
    });
  }

  if (!candidates.length) return null;

  candidates.sort((a, b) => {
    if (a.isAirline !== b.isAirline) return a.isAirline ? -1 : 1;
    return a.price - b.price;
  });

  const best = candidates[0];
  return {
    url: best.url,
    postData: best.postData,
    bookWith: best.bookWith,
    isAirline: best.isAirline,
  };
}

/**
 * Extrai pares [chave, valor] do `post_data` form-urlencoded (ex.: `u=___...`)
 * sem corromper payloads assinados quando não há caracteres escapados.
 */
export function parsePostDataPairs(postData: string): [string, string][] {
  return postData
    .split("&")
    .filter(Boolean)
    .map((part) => {
      const idx = part.indexOf("=");
      if (idx === -1) return [safeDecode(part), ""];
      return [safeDecode(part.slice(0, idx)), safeDecode(part.slice(idx + 1))];
    });
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Gera página HTML mínima que envia automaticamente o POST oficial de checkout
 * para a companhia aérea / vendedor selecionado (com fallback clicável caso JS esteja bloqueado).
 */
export function renderAutoSubmitCheckoutHtml(input: {
  targetUrl: string;
  postData: string;
  sellerName: string;
  fallbackUrl: string;
}): string {
  const fields = parsePostDataPairs(input.postData)
    .map(([name, val]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(val)}" />`)
    .join("\n      ");

  const safeTarget = escapeHtml(input.targetUrl);
  const safeSeller = escapeHtml(input.sellerName);
  const safeFallback = escapeHtml(input.fallbackUrl);

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>Indo para a compra · ${safeSeller}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b111b;
      color: #f4f7fb;
    }
    @media (prefers-color-scheme: light) {
      body { background: #f6f8fb; color: #0f172a; }
      .card { background: #ffffff; border-color: rgba(15, 23, 42, 0.12); }
      .muted { color: #475569; }
    }
    .card {
      max-width: 420px;
      width: 100%;
      text-align: center;
      padding: 28px 24px;
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
    h1 { margin: 0 0 8px; font-size: 1.15rem; font-weight: 600; }
    .muted { margin: 0 0 20px; font-size: 0.92rem; color: #94a3b8; line-height: 1.45; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      padding: 0 20px;
      border-radius: 999px;
      border: 0;
      background: #0ea5e9;
      color: #ffffff;
      font: 600 0.95rem/1 inherit;
      cursor: pointer;
      text-decoration: none;
    }
    .alt { display: block; margin-top: 14px; font-size: 0.85rem; color: #38bdf8; text-decoration: none; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Levando você para a compra na ${safeSeller}…</h1>
    <p class="muted">Abrindo diretamente a reserva deste voo. Se não redirecionar em instantes, clique abaixo.</p>
    <form id="checkout-form" method="POST" action="${safeTarget}">
      ${fields}
      <button type="submit" class="btn">Ir para a compra na ${safeSeller}</button>
    </form>
    <a class="alt" href="${safeFallback}" rel="noopener noreferrer">Pesquisar esta viagem</a>
  </main>
  <script>document.getElementById("checkout-form").submit();</script>
</body>
</html>`;
}

export function renderBookingFallback(url: string, reason: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Confira a tarifa · Travel Vision</title>
<style>body{color-scheme:light dark;background:Canvas;color:CanvasText;font:1rem/1.6 system-ui;margin:12vh auto;padding:24px;max-width:34rem}
h1{font-size:1.5rem}a{display:inline-block;background:#006499;color:white;padding:12px 20px;border-radius:12px}</style></head>
<body><main><h1>Confira a tarifa novamente</h1><p>${escapeHtml(reason)}</p>
<p>Pesquise as mesmas datas no parceiro. O voo e o preço podem mudar.</p>
<a rel="noreferrer sponsored" href="${escapeHtml(url)}">Pesquisar esta viagem</a></main></body></html>`;
}
