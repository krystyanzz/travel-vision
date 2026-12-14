import { describe, expect, it } from "vitest";
import {
  applyAffiliateTracking,
  parseStrictHttpsUrl,
  resolveOutboundBookingUrl,
  sanitizeAffiliateSubId,
  travelpayoutsMarkerValue,
  wrapAffiliateUrl,
} from "./affiliateLinks";
import { buildDecolarUrl, buildSkyscannerBrUrl, resolveDirectPurchaseFallback } from "./brazilBookingLinks";
import { TravelpayoutsCashProvider } from "../providers/cash/travelpayouts";

const trip = { origin: "GRU", destination: "REC", departDate: "2027-02-10" } as const;
const IMPACT = "https://skyscanner.pxf.io/c/1234567/1027991/13416";

describe("affiliateLinks — fallback sem variáveis", () => {
  it.each([
    { ...trip, carrier: "G3" },
    { ...trip, carrier: "LA", returnDate: "2027-02-20" },
    { ...trip },
    { ...trip, cabin: "business" as const },
    { ...trip, carrier: "ZZ", cabin: "first" as const },
  ])("preserva 100% o comportamento brasileiro (%o)", input => {
    expect(resolveOutboundBookingUrl(input)).toEqual(resolveDirectPurchaseFallback(input));
    expect(resolveOutboundBookingUrl(input, { SKYSCANNER_AFFILIATE_BASE_URL: "", DECOLAR_AFFILIATE_BASE_URL: "  " }))
      .toEqual(resolveDirectPurchaseFallback(input));
  });
});

describe("wrapAffiliateUrl", () => {
  const target = buildSkyscannerBrUrl({ ...trip, cabin: "business" });

  it("usa a query ?u= em bases Impact sem placeholder", () => {
    const wrapped = wrapAffiliateUrl(target, IMPACT)!;
    const parsed = new URL(wrapped);
    expect(parsed.origin + parsed.pathname).toBe(IMPACT);
    expect(parsed.searchParams.get("u")).toBe(target);
    expect(wrapAffiliateUrl(target, `${IMPACT}?u=`)).toBe(wrapped);
  });

  it("substitui {url} codificado e preserva demais parâmetros do template", () => {
    const wrapped = wrapAffiliateUrl(target, "https://track.example.com/r?subId=tv&url={url}")!;
    const parsed = new URL(wrapped);
    expect(parsed.hostname).toBe("track.example.com");
    expect(parsed.searchParams.get("subId")).toBe("tv");
    expect(parsed.searchParams.get("url")).toBe(target);
  });

  it("é determinístico", () => {
    expect(wrapAffiliateUrl(target, IMPACT)).toBe(wrapAffiliateUrl(target, IMPACT));
  });

  it.each([
    "http://skyscanner.pxf.io/c/1",
    "javascript:alert(1)//{url}",
    "data:text/html,<script>alert(1)</script>",
    "//evil.example.com/?u={url}",
    "https://user:pass@skyscanner.pxf.io/c/1",
    "https://127.0.0.1/c/1",
    "https://localhost/c/1",
    "https://skyscanner.pxf.io:8443/c/1",
    "https://{url}/c/1?x=1",
    "https://skyscanner.pxf.io/{url}?a=1",
    "https://skyscanner.pxf.io/c?a={url}&b={url}",
    "https://skyscanner.pxf.io/c 1",
    "https://evil.example.com\\@skyscanner.pxf.io/",
    "ftp://skyscanner.pxf.io/c/1",
    "not a url",
  ])("rejeita template inseguro %s", template => {
    expect(wrapAffiliateUrl(target, template)).toBeNull();
  });

  it.each([
    "https://track.example.com/r?a=1#{url}",
    "https://track.example.com/r#frag?u={url}",
    "https://track.example.com/r?a=1#x&u={url}",
    "https://track.example.com/r?{url}=1",
    "https://track.example.com/r?u=prefix{url}",
    "https://track.example.com/r?u={url}&u=other",
    "https://track.example.com/r;{url}?a=1",
  ])("rejeita {url} fora de um valor inteiro de parâmetro da query: %s", template => {
    expect(wrapAffiliateUrl(target, template)).toBeNull();
  });

  it("aceita {url} como valor da query mesmo com fragmento após ela", () => {
    const wrapped = wrapAffiliateUrl(target, "https://track.example.com/r?u={url}#top")!;
    const parsed = new URL(wrapped);
    expect(parsed.searchParams.get("u")).toBe(target);
    expect(parsed.hash).toBe("#top");
  });

  it.each([
    "https://tracker.corp.internal/r?u={url}",
    "https://tracker.corp.internal/c/1",
    "https://printer.local/c/1",
    "https://app.dev.localhost/c/1",
    "https://router.lan/c/1",
    "https://nas.home/c/1",
    "https://intranet.acme.corp/c/1",
    "https://srv.intranet/c/1",
    "https://db.localdomain/c/1",
    "https://router.home.arpa/c/1",
    "https://1.0.0.127.in-addr.arpa/c/1",
    "https://affiliate.test/c/1",
  ])("rejeita hosts internos/privados com múltiplos rótulos: %s", template => {
    expect(wrapAffiliateUrl(target, template)).toBeNull();
  });

  it("recusa destinos não HTTPS", () => {
    expect(wrapAffiliateUrl("https://loja.com.br/x", IMPACT)).toBeNull();
    expect(wrapAffiliateUrl("http://www.decolar.com/x", IMPACT)).toBeNull();
    expect(wrapAffiliateUrl("javascript:alert(1)", IMPACT)).toBeNull();
  });

  it("parseStrictHttpsUrl aceita somente https em host público", () => {
    expect(parseStrictHttpsUrl("https://www.decolar.com/shop")?.hostname).toBe("www.decolar.com");
    expect(parseStrictHttpsUrl("HTTP://www.decolar.com/shop")).toBeNull();
    expect(parseStrictHttpsUrl("https://intranet/shop")).toBeNull();
    expect(parseStrictHttpsUrl("https://tracker.corp.internal/shop")).toBeNull();
    expect(parseStrictHttpsUrl("https://skyscanner.pxf.io/shop")?.hostname).toBe("skyscanner.pxf.io");
  });
});

describe("resolveOutboundBookingUrl / applyAffiliateTracking", () => {
  const env = { SKYSCANNER_AFFILIATE_BASE_URL: IMPACT, DECOLAR_AFFILIATE_BASE_URL: "https://decolar.afiliados.example.com/go?to={url}" };

  it("embrulha Skyscanner BR (cabines premium) com o tracking Impact", () => {
    const input = { ...trip, cabin: "business" as const };
    const action = resolveOutboundBookingUrl(input, env);
    expect(action.label).toBe("Pesquisar esta viagem");
    expect(new URL(action.url).searchParams.get("u")).toBe(buildSkyscannerBrUrl(input));
  });

  it("embrulha Decolar (econômica sem cia conhecida)", () => {
    const action = resolveOutboundBookingUrl(trip, env);
    expect(action.targetName).toBe("Decolar");
    expect(new URL(action.url).hostname).toBe("decolar.afiliados.example.com");
    expect(new URL(action.url).searchParams.get("to")).toBe(buildDecolarUrl(trip));
  });

  it.each(["CM"])("preserva o link direto da companhia aérea %s", carrier => {
    const input = { ...trip, carrier };
    expect(resolveOutboundBookingUrl(input, env)).toEqual(resolveDirectPurchaseFallback(input));
  });

  it("mantém o link original quando o template configurado é inválido", () => {
    const action = resolveOutboundBookingUrl(trip, { DECOLAR_AFFILIATE_BASE_URL: "javascript:alert(1)?x={url}" });
    expect(action.url).toBe(buildDecolarUrl(trip));
  });

  it("não aplica wrapper de um parceiro ao outro nem a hosts desconhecidos", () => {
    const decolar = { kind: "search" as const, url: buildDecolarUrl(trip), label: "Comprar na Decolar", targetName: "Decolar" };
    expect(applyAffiliateTracking(decolar, { SKYSCANNER_AFFILIATE_BASE_URL: IMPACT })).toEqual(decolar);
    const other = { kind: "search" as const, url: "https://www.skyscanner.com.br.evil.example.com/x", label: "x", targetName: "x" };
    expect(applyAffiliateTracking(other, env)).toEqual(other);
  });
});

describe("Travelpayouts marker + SubID", () => {
  it("sanitiza o SubID em [a-zA-Z0-9_-]{1,32}", () => {
    expect(sanitizeAffiliateSubId(" explorar_home-1 ")).toBe("explorar_home-1");
    expect(sanitizeAffiliateSubId("a".repeat(33))).toBeUndefined();
    expect(sanitizeAffiliateSubId("x&marker=666")).toBeUndefined();
    expect(sanitizeAffiliateSubId("<script>")).toBeUndefined();
    expect(sanitizeAffiliateSubId("")).toBeUndefined();
  });

  it("anexa o SubID ao marker no formato ID.SubID somente quando ambos são válidos", () => {
    expect(travelpayoutsMarkerValue("123456", "tv_explore")).toBe("123456.tv_explore");
    expect(travelpayoutsMarkerValue("123456", "bad id!")).toBe("123456");
    expect(travelpayoutsMarkerValue("123456", undefined)).toBe("123456");
    expect(travelpayoutsMarkerValue(undefined, "tv_explore")).toBeUndefined();
    expect(travelpayoutsMarkerValue("12&x=1", "tv")).toBeUndefined();
    expect(travelpayoutsMarkerValue("123456.existing", "tv")).toBe("123456.existing");
  });

  it("aplica marker.SubID nos deep links do TravelpayoutsCashProvider", async () => {
    const row = { origin: "GRU", destination: "REC", origin_airport: "GRU", destination_airport: "REC", price: 420,
      airline: "G3", flight_number: 1500, departure_at: "2027-02-10T10:00:00-03:00", transfers: 0, link: "/search/GRU1002REC1" };
    const provider = new TravelpayoutsCashProvider({
      apiKey: "test-token", marker: "123456", subId: "tv_hubs", now: () => new Date("2026-12-11T12:00:00Z"),
      fetcher: async () => new Response(JSON.stringify({ success: true, data: [row] }), { status: 200 }),
    });
    const result = await provider.fetchExploreFares("GRU", undefined, 30);
    expect(result.status).toBe("OK");
    if (result.status === "OK") {
      expect(new URL(result.fares[0].deepLink!).searchParams.get("marker")).toBe("123456.tv_hubs");
    }
  });
});
