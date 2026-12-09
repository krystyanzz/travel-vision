"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchExplore } from "@/lib/exploreApi";
import { Assistant } from "./Assistant";
import { defaultMonitorOrigin, readRememberedOrigin, type MetroOrigins } from "./exploreState";
import { brl, localCivilDate } from "./format";
import { homeCopy } from "./homeCopy";
import {
  buildMobileRadarDeals,
  MOBILE_HOME_HUBS,
  projectRadarMap,
  type MobileRadarDeal,
} from "./mobileHomeRadar";
import { QuickSearch } from "./QuickSearch";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";
import { Sheet, useMedia } from "./ui/Sheet";
import { rememberOrigin } from "./useHomeAirport";

const QUICK_PROMPTS = [
  { label: "Lisboa · mar", query: "Lisboa em março" },
  { label: "Recife · jan", query: "Recife em janeiro" },
] as const;

type RadarState =
  | { status: "loading"; deals: MobileRadarDeal[] }
  | { status: "ready"; deals: MobileRadarDeal[] }
  | { status: "error"; deals: MobileRadarDeal[] };

/**
 * Home Mobile (<= 768px): Direção D + F — Cinema de Aviação (Dreamliner full-bleed + busca Liquid Glass)
 * combinada com o Mapa Interativo de Rotas ao Vivo (arcos luminosos + pins de preço clicáveis do Neon).
 * Invisível no desktop (>= 769px); preserva o menu inferior de 5 abas intacto.
 */
export function MobileHomeShowcase({
  awardLive = false,
  metroOrigins = {},
}: {
  awardLive?: boolean;
  metroOrigins?: MetroOrigins;
}) {
  const copy = homeCopy(awardLive);
  const isMobile = useMedia("(max-width: 768px)");
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState("GRU");
  const [originSheetOpen, setOriginSheetOpen] = useState(false);
  const [assistantSheetQuery, setAssistantSheetQuery] = useState<string | null>(null);
  const [datesSheetOpen, setDatesSheetOpen] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(false);
  const [radar, setRadar] = useState<RadarState>({ status: "loading", deals: [] });
  const [selectedDest, setSelectedDest] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Lê aeroporto lembrado pelo usuário; se não houver, detecta silenciosamente pela borda (sem pedir permissão).
  useEffect(() => {
    const resolved = defaultMonitorOrigin({
      urlOrigins: null,
      remembered: readRememberedOrigin(),
      metros: metroOrigins,
    })?.airport;
    if (resolved) {
      setOrigin(resolved);
      return;
    }
    if (!isMobile) return;
    const controller = new AbortController();
    fetch("/api/geo/origin", { signal: controller.signal, cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((geo: { airport?: string | null; fallbackHub?: string | null } | null) => {
        if (controller.signal.aborted || !geo) return;
        const known = new Set<string>(MOBILE_HOME_HUBS.map((h) => h.code));
        const pick =
          (geo.airport && known.has(geo.airport) ? geo.airport : null) ??
          (geo.fallbackHub && known.has(geo.fallbackHub) ? geo.fallbackHub : null);
        if (pick) setOrigin(pick);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isMobile, metroOrigins]);

  // Busca tarifas reais no Neon SOMENTE no mobile (<= 768px) — zero fetch desperdiçado no Desktop
  useEffect(() => {
    if (!isMobile) return;
    const controller = new AbortController();
    setRadar((prev) => ({ status: "loading", deals: prev.deals }));
    fetchExplore(
      {
        origins: [origin],
        destinations: [],
        cabin: "",
        mode: "both",
        programs: [],
        minDealScore: null,
        verdict: "",
        directOnly: false,
        userCpmCostBrl: null,
        limit: 40,
      },
      controller.signal,
    )
      .then((outcome) => {
        if (controller.signal.aborted) return;
        if (!outcome.ok) {
          setRadar({ status: "error", deals: [] });
          return;
        }
        const today = localCivilDate(new Date());
        const deals = buildMobileRadarDeals(outcome.data.items, origin, today, 5);
        setRadar({ status: "ready", deals });
        setSelectedDest((prev) =>
          prev && deals.some((d) => d.destination === prev) ? prev : (deals[0]?.destination ?? null),
        );
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") return;
        setRadar({ status: "error", deals: [] });
      });
    return () => controller.abort();
  }, [isMobile, origin]);

  const mapLayout = useMemo(() => projectRadarMap(origin, radar.deals, 340, 260), [origin, radar.deals]);
  const topDeal = radar.deals[0] ?? null;
  const activeDeal =
    radar.deals.find((d) => d.destination === selectedDest) ?? topDeal;

  function submitQuery(raw?: string) {
    const target = (raw ?? query).trim();
    setAssistantSheetQuery(target || `Voos saindo de ${origin}`);
  }

  function pickOrigin(code: string) {
    setOrigin(code);
    rememberOrigin(code);
    setOriginSheetOpen(false);
  }

  return (
    <div className="m-home-showcase m-df-home" data-testid="mobile-home-showcase">
      {/* 1. HERO ATMOSFÉRICO LIMPO: busca rápida + menor tarifa real (sem avião no fundo) */}
      <section className="m-df-hero" aria-labelledby="m-df-title">
        <div className="m-df-hero-aura" aria-hidden="true" />

        <div className="container m-df-hero-inner">
          <div className="m-df-origin-row">
            <button
              type="button"
              className="m-df-origin-pill"
              onClick={() => setOriginSheetOpen(true)}
              aria-label={`Aeroporto de saída: ${origin}. Toque para trocar`}
            >
              <span className="m-df-origin-dot" aria-hidden="true" />
              <span>Saindo de</span>
              <strong className="mono" translate="no">{origin}</strong>
              <svg width="12" height="12" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M5 7.5 10 12.5 15 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <span className="m-df-kicker-tag">
              {awardLive ? "Dinheiro + milhas" : "Preços reais"}
            </span>
          </div>

          <h1 id="m-df-title" className="m-df-h1">
            Para onde o seu <span className="m-df-accent">próximo voo</span> leva?
          </h1>
          <p className="m-df-lead">{copy.desktopLead}</p>

          <form
            className="m-df-search"
            onSubmit={(e) => {
              e.preventDefault();
              submitQuery();
            }}
          >
            <label htmlFor="m-df-input" className="visually-hidden">
              Para onde você quer ir?
            </label>
            <input
              ref={inputRef}
              id="m-df-input"
              type="text"
              className="m-df-input"
              placeholder="Buscar voo ou perguntar…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
              autoComplete="off"
            />
            <button type="submit" className="m-df-search-go" aria-label="Buscar voos">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" />
                <path d="M16 16l4 4" />
              </svg>
            </button>
          </form>

          <div className="m-df-chips" role="group" aria-label="Atalhos de busca">
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="m-df-chip"
                onClick={() => submitQuery(item.query)}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              className="m-df-chip is-accent"
              onClick={() => setDatesSheetOpen(true)}
              data-testid="mobile-home-dates-link"
            >
              Escolher datas
            </button>
          </div>

          {/* Card destaque da menor tarifa real saindo da origem escolhida */}
          {topDeal ? (
            <Link href={topDeal.href} className="m-df-peek" data-testid="mobile-home-top-deal">
              <div className="m-df-peek-left">
                <span className="m-df-peek-k">Menor preço de {topDeal.origin}</span>
                <strong className="m-df-peek-route">
                  {topDeal.destinationCity} <span className="m-df-peek-iata mono" translate="no">({topDeal.destination})</span>
                </strong>
                <span className="m-df-peek-meta">
                  {[topDeal.shortDate, topDeal.carrierName, topDeal.stopsLabel].filter(Boolean).join(" · ")}
                </span>
              </div>
              <div className="m-df-peek-right">
                <strong className="m-df-peek-price mono">{brl(topDeal.cashBrl)}</strong>
                {topDeal.breakEvenLabel ? (
                  <span className="m-df-peek-eq">Equilíbrio: {topDeal.breakEvenLabel}</span>
                ) : null}
              </div>
            </Link>
          ) : radar.status === "loading" ? (
            <div className="m-df-peek is-skeleton" aria-hidden="true">
              <div className="m-df-peek-left">
                <span className="m-df-skel-line is-xs" />
                <span className="m-df-skel-line is-md" />
                <span className="m-df-skel-line is-sm" />
              </div>
              <div className="m-df-peek-right">
                <span className="m-df-skel-line is-price" />
                <span className="m-df-skel-line is-xs" />
              </div>
            </div>
          ) : (
            <Link href={`/explorar?origins=${encodeURIComponent(origin)}`} className="m-df-peek">
              <div className="m-df-peek-left">
                <span className="m-df-peek-k">Radar ao vivo</span>
                <strong className="m-df-peek-route">Explorar tarifas de {origin}</strong>
                <span className="m-df-peek-meta">Toque para ver todas as rotas monitoradas</span>
              </div>
              <div className="m-df-peek-right">
                <span className="m-df-peek-arrow" aria-hidden="true">→</span>
              </div>
            </Link>
          )}
        </div>
      </section>

      {/* 2. F · MAPA DE ROTAS AO VIVO: arcos luminosos + pins clicáveis + ficha da rota selecionada */}
      <section className="m-df-radar-sec" aria-labelledby="m-df-radar-title">
        <div className="container">
          <div className="m-df-sec-head">
            <div>
              <h2 id="m-df-radar-title">Rotas no seu radar</h2>
              <p className="m-df-sec-sub">Toque em um preço no mapa para comparar na hora.</p>
            </div>
            <Link href={`/explorar?origins=${encodeURIComponent(origin)}`} className="m-df-sec-all">
              Ver todas →
            </Link>
          </div>

          <div className="m-df-map-shell">
            <div className="m-df-map-stage">
              <svg
                className="m-df-map-svg"
                viewBox={`0 0 ${mapLayout.width} ${mapLayout.height}`}
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="mDfArcActive" x1="0" y1="1" x2="1" y2="0">
                    <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.4" />
                    <stop offset="100%" stopColor="#7dd3fc" stopOpacity="1" />
                  </linearGradient>
                </defs>

                {/* Grade atmosférica sutil */}
                <g className="m-df-map-grid">
                  <path d="M 0 68 Q 170 54 340 68" />
                  <path d="M 0 138 Q 170 128 340 138" />
                  <path d="M 0 206 Q 170 200 340 206" />
                  <path d="M 88 0 Q 98 130 80 260" />
                  <path d="M 184 0 Q 178 130 190 260" />
                  <path d="M 276 0 Q 266 130 282 260" />
                </g>

                {/* Silhuetas geográficas alinhadas à projeção real */}
                <g className="m-df-map-land">
                  {mapLayout.landPaths.map((d, idx) => (
                    <path key={idx} d={d} />
                  ))}
                </g>

                {/* Arcos curvos saindo da origem */}
                {mapLayout.pins.map((pin) => {
                  const active = activeDeal?.destination === pin.deal.destination;
                  return (
                    <g key={pin.deal.id}>
                      <path
                        d={pin.arcPath}
                        className={`m-df-map-arc${active ? " is-active" : ""}`}
                        stroke={active ? "url(#mDfArcActive)" : undefined}
                      />
                      <circle
                        cx={pin.x}
                        cy={pin.y}
                        r={active ? 4.2 : 2.8}
                        className={`m-df-map-dot${active ? " is-active" : ""}`}
                      />
                    </g>
                  );
                })}

                {mapLayout.hub ? (
                  <g>
                    <circle cx={mapLayout.hub.x} cy={mapLayout.hub.y} r="9" className="m-df-hub-halo" />
                    <circle cx={mapLayout.hub.x} cy={mapLayout.hub.y} r="4.2" className="m-df-hub-dot" />
                  </g>
                ) : null}
              </svg>

              {/* Pins clicáveis de preço vivo */}
              {mapLayout.pins.map((pin) => {
                const active = activeDeal?.destination === pin.deal.destination;
                return (
                  <button
                    key={pin.deal.id}
                    type="button"
                    className={`m-df-pin${active ? " is-active" : ""}`}
                    style={{
                      left: `${(pin.labelX / mapLayout.width) * 100}%`,
                      top: `${(pin.labelY / mapLayout.height) * 100}%`,
                    }}
                    aria-pressed={active}
                    aria-label={`${pin.deal.destinationCity} (${pin.deal.destination}), ${brl(pin.deal.cashBrl)}`}
                    onClick={() => setSelectedDest(pin.deal.destination)}
                  >
                    <span className="m-df-pin-iata mono" translate="no">{pin.deal.destination}</span>
                    <span className="m-df-pin-price mono">{brl(pin.deal.cashBrl)}</span>
                  </button>
                );
              })}

              {mapLayout.hub ? (
                <span
                  className="m-df-hub-pill"
                  style={{
                    left: `${(mapLayout.hub.x / mapLayout.width) * 100}%`,
                    top: `${Math.min(91, (mapLayout.hub.y / mapLayout.height) * 100 + 8)}%`,
                  }}
                >
                  <span className="m-df-hub-pill-dot" aria-hidden="true" />
                  <span className="mono" translate="no">{mapLayout.hub.code}</span>
                </span>
              ) : null}
            </div>

            {/* Cartão da rota selecionada (encaixado na base do mapa estilo Apple Maps) */}
            <div className="m-df-sheet-dock">
              <span className="m-df-grabber" aria-hidden="true" />
              {activeDeal ? (
                <>
                  <div className="m-df-selected">
                    <div className="m-df-sel-left">
                      <span className="m-df-sel-route mono" translate="no">
                        {activeDeal.origin} ✈ {activeDeal.destination}
                      </span>
                      <strong className="m-df-sel-cities">
                        {activeDeal.originCity} → {activeDeal.destinationCity}
                      </strong>
                      <span className="m-df-sel-meta">
                        {[activeDeal.shortDate, activeDeal.carrierName, activeDeal.stopsLabel].filter(Boolean).join(" · ")}
                      </span>
                      {activeDeal.breakEvenLabel ? (
                        <span className="m-df-sel-eq">
                          Equilíbrio: {activeDeal.breakEvenLabel} · faixa estimada
                        </span>
                      ) : null}
                    </div>
                    <div className="m-df-sel-right">
                      <strong className="m-df-sel-price mono">{brl(activeDeal.cashBrl)}</strong>
                      <Link href={activeDeal.href} className="m-df-sel-cta">
                        Ver voos →
                      </Link>
                    </div>
                  </div>

                  {/* Alternativa acessível em lista horizontal para seleção rápida com o polegar */}
                  {radar.deals.length > 1 ? (
                    <div className="m-df-dest-rail" role="tablist" aria-label="Destinos no radar">
                      {radar.deals.map((deal) => {
                        const active = activeDeal.destination === deal.destination;
                        return (
                          <button
                            key={deal.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            className={`m-df-dest-chip${active ? " is-active" : ""}`}
                            onClick={() => setSelectedDest(deal.destination)}
                          >
                            <span>{deal.destinationCity}</span>
                            <strong className="mono">{brl(deal.cashBrl)}</strong>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="m-df-empty-dock">
                  <p>
                    {radar.status === "loading"
                      ? `Carregando rotas saindo de ${origin}…`
                      : `Ainda sem tarifas coletadas para ${origin}. Troque o aeroporto ou abra o Explorar.`}
                  </p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOriginSheetOpen(true)}>
                    Trocar aeroporto
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 3. ATALHOS ENXUTOS DE AÇÃO (Férias, Telegram, Simulador e Carteira) */}
      <section className="m-df-actions-sec" aria-label="Ferramentas rápidas">
        <div className="container">
          <div className="m-df-action-grid">
            <Link href="/ferias" className="m-df-action-tile">
              <span className="m-df-action-icon is-sky" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                  <rect x="3.5" y="5.5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.9" />
                  <path d="M8 3.25v3.5M16 3.25v3.5M3.5 10.25h17" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
              </span>
              <strong>Férias baratas</strong>
              <span>Melhor mês por duração</span>
            </Link>

            <button type="button" className="m-df-action-tile" onClick={() => setTelegramOpen(true)}>
              <span className="m-df-action-icon is-tg" aria-hidden="true">
                <TelegramIcon size={19} />
              </span>
              <strong>Alertas Telegram</strong>
              <span>Vigiar quedas sem senha</span>
            </button>
          </div>

          <div className="m-df-links">
            <Link href="/simulador" className="m-df-link-row">
              <div>
                <strong>Simulador do milheiro</strong>
                <span>Milhas vs. dinheiro e bônus de transferência</span>
              </div>
              <span aria-hidden="true">›</span>
            </Link>
            <Link href="/carteira" className="m-df-link-row">
              <div>
                <strong>Minha carteira de pontos</strong>
                <span>Saldos locais sem pedir sua senha</span>
              </div>
              <span aria-hidden="true">›</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Sheet de troca de aeroporto de saída */}
      {originSheetOpen ? (
        <Sheet
          id="mobile-origin-sheet"
          label="Escolher aeroporto de saída"
          onClose={() => setOriginSheetOpen(false)}
          className="m-search-sheet"
        >
          <div className="m-df-origin-sheet">
            <p className="m-df-origin-sheet-sub">
              Mostramos os menores preços reais e o mapa de rotas saindo do aeroporto escolhido.
            </p>
            <div className="m-df-hub-grid">
              {MOBILE_HOME_HUBS.map((hub) => {
                const selected = hub.code === origin;
                return (
                  <button
                    key={hub.code}
                    type="button"
                    className={`m-df-hub-option${selected ? " is-active" : ""}`}
                    aria-pressed={selected}
                    onClick={() => pickOrigin(hub.code)}
                  >
                    <strong className="mono" translate="no">{hub.code}</strong>
                    <span>{hub.label.replace(/\s*\([A-Z]{3}\)$/, "")}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Sheet>
      ) : null}

      {/* Folha real do Assistente */}
      {assistantSheetQuery !== null ? (
        <Sheet
          id="mobile-assistant-sheet"
          label="Assistente de viagem"
          onClose={() => setAssistantSheetQuery(null)}
          className="m-search-sheet"
        >
          <div className="m-search-sheet-body">
            <Assistant initialQuery={assistantSheetQuery} />
          </div>
        </Sheet>
      ) : null}

      {/* Folha real de Busca por datas */}
      {datesSheetOpen ? (
        <Sheet
          id="mobile-dates-sheet"
          label="Buscar por datas"
          onClose={() => setDatesSheetOpen(false)}
          className="m-search-sheet"
        >
          <div className="m-search-sheet-body">
            <QuickSearch />
          </div>
        </Sheet>
      ) : null}

      {telegramOpen ? <TelegramConnectSheet onClose={() => setTelegramOpen(false)} /> : null}
    </div>
  );
}
