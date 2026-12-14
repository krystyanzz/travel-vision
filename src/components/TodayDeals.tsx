"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { fetchExplore } from "@/lib/exploreApi";
import { useMedia } from "./ui/Sheet";
import { homeBreakEven } from "./homeFare";
import { useSavedMilheiro } from "./userMilheiro";
import { defaultMonitorOrigin, readRememberedOrigin, type MetroOrigins } from "./exploreState";
import { localCivilDate } from "./format";
import {
  pickTodayDeals,
  TODAY_DEALS_MAX,
  todayDealsEmptyMessage,
  todayDealsExploreHref,
  todayDealsSummary,
  type TodayDealCard,
} from "./todayDealsHelpers";

const SKELETON_CARDS = 6;

type GeoOriginPayload = {
  airport: string | null;
  fallbackHub: string | null;
  city: string | null;
};

type State =
  | { status: "loading"; origin: string | null; originCity: string | null }
  | { status: "ready"; origin: string | null; originCity: string | null; cards: TodayDealCard[] }
  | { status: "error"; origin: string | null; originCity: string | null };

async function fetchSilentGeoOrigin(signal: AbortSignal): Promise<GeoOriginPayload | null> {
  try {
    const res = await fetch("/api/geo/origin", { signal, cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Partial<GeoOriginPayload> | null;
    if (!data || typeof data !== "object") return null;
    return {
      airport: typeof data.airport === "string" ? data.airport : null,
      fallbackHub: typeof data.fallbackHub === "string" ? data.fallbackHub : null,
      city: typeof data.city === "string" ? data.city : null,
    };
  } catch {
    return null;
  }
}

/**
 * Origem lembrada pela busca (mesma chave de useHomeAirport), só lida no navegador, dentro de efeito.
 * Código de cidade (SAO, RIO, BHZ) vira o aeroporto principal para definir a origem inicial.
 */
function rememberedOrigin(metros: MetroOrigins): string | null {
  return defaultMonitorOrigin({ urlOrigins: null, remembered: readRememberedOrigin(), metros })?.airport ?? null;
}

export function TodayDeals({ metroOrigins }: { metroOrigins: MetroOrigins }) {
  const isDesktop = useMedia("(min-width: 769px)");
  const { savedMilheiro } = useSavedMilheiro();
  const [state, setState] = useState<State>({ status: "loading", origin: null, originCity: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // `.d-home-page` fica oculta no mobile (<= 768px): evita fetch desperdiçado de 100 linhas no Neon.
    if (!isDesktop) return;
    const controller = new AbortController();
    let active = true;

    async function load() {
      const remembered = rememberedOrigin(metroOrigins);
      let origin = remembered;
      let fallbackHub: string | null = null;
      let originCity: string | null = null;

      if (!origin) {
        const geo = await fetchSilentGeoOrigin(controller.signal);
        if (!active || controller.signal.aborted) return;
        origin = geo?.airport ?? null;
        fallbackHub = geo?.fallbackHub ?? null;
        originCity = geo?.city ?? null;
      }

      setState({ status: "loading", origin, originCity });
      const queryOrigins = [...new Set([origin, fallbackHub].filter((code): code is string => Boolean(code)))];

      const outcome = await fetchExplore(
        {
          origins: queryOrigins,
          destinations: [],
          cabin: "",
          mode: "both",
          programs: [],
          minDealScore: null,
          verdict: "",
          directOnly: false,
          userCpmCostBrl: null,
          limit: 100,
        },
        controller.signal,
      );

      if (!active || controller.signal.aborted) return;
      if (!outcome.ok) return setState({ status: "error", origin, originCity });

      const now = new Date();
      const today = localCivilDate(now);
      let cards = pickTodayDeals(outcome.data.items, { today, now, origin });
      let displayOrigin = origin;
      let displayCity = originCity;

      // Se a cidade detectada tiver poucas rotas em cache, complementa com o hub monitorado mais próximo.
      if (origin && fallbackHub && fallbackHub !== origin && cards.length < TODAY_DEALS_MAX) {
        const seenDest = new Set(cards.map((c) => c.destination));
        const fallbackCards = pickTodayDeals(outcome.data.items, { today, now, origin: fallbackHub })
          .filter((c) => !seenDest.has(c.destination));
        if (cards.length === 0 && fallbackCards.length > 0) {
          displayOrigin = fallbackHub;
          displayCity = null;
        }
        cards = [...cards, ...fallbackCards].slice(0, TODAY_DEALS_MAX);
      }

      setState({ status: "ready", origin: displayOrigin, originCity: displayCity, cards });
    }

    load().catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      if (active) setState((prev) => ({ status: "error", origin: prev.origin, originCity: prev.originCity }));
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt, isDesktop, metroOrigins]);

  const retry = useCallback(() => setAttempt(n => n + 1), []);
  const exploreHref = todayDealsExploreHref(state.origin);
  const synthetic = state.status === "ready" && state.cards.some(card => card.isSynthetic);

  return (
    <section className="section today-deals" aria-labelledby="today-deals-title">
      <div className="container">
        <div className="today-deals-head">
          <div>
            <span className="eyebrow">
              {state.origin
                ? state.originCity
                  ? `Saindo de ${state.originCity} (${state.origin})`
                  : `Saindo de ${state.origin}`
                : "Dinheiro e milhas"}
            </span>
            <h2 id="today-deals-title">Ofertas de hoje</h2>
          </div>
          <Link href={exploreHref} className="today-deals-all">
            Ver todas no Explorar <span aria-hidden="true">→</span>
          </Link>
        </div>

        {/* Só um resumo é anunciado; a grade de links não é lida inteira quando a busca termina. */}
        <p className="visually-hidden" aria-live="polite">
          {state.status === "loading"
            ? "Carregando ofertas…"
            : state.status === "ready"
              ? todayDealsSummary(state.cards.length)
              : ""}
        </p>

        <div className="today-deals-body" aria-busy={state.status === "loading"}>
          {state.status === "loading" && (
            <>
              <ul className="today-deals-grid" aria-hidden="true">
                {Array.from({ length: SKELETON_CARDS }, (_, i) => (
                  <li key={i} className="today-deals-card today-deals-skeleton">
                    <span className="today-deals-bone today-deals-bone-sm" />
                    <span className="today-deals-bone today-deals-bone-lg" />
                    <span className="today-deals-bone today-deals-bone-md" />
                    <span className="today-deals-bone today-deals-bone-sm" />
                  </li>
                ))}
              </ul>
            </>
          )}

          {state.status === "error" && (
            <div className="today-deals-message" role="status">
              <p>Não conseguimos carregar as ofertas agora.</p>
              <div className="today-deals-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>
                  Tentar de novo
                </button>
                <Link href={exploreHref} className="btn btn-ghost btn-sm">
                  Abrir o Explorar
                </Link>
              </div>
            </div>
          )}

          {state.status === "ready" && state.cards.length === 0 && (
            <div className="today-deals-message">
              <p>{todayDealsEmptyMessage(state.origin)}</p>
              <div className="today-deals-actions">
                <Link href={exploreHref} className="btn btn-secondary btn-sm">
                  Abrir o Explorar
                </Link>
              </div>
            </div>
          )}

          {state.status === "ready" && state.cards.length > 0 && (
            <>
              <ul className="today-deals-grid">
                {state.cards.map((card) => {
                  const estimate = homeBreakEven(card.cashBrl, card.origin, card.destination, Boolean(card.returnDate), savedMilheiro);
                  return (
                    <li key={card.destination}>
                      <Link href={card.href} className="today-deals-card">
                        <span className="m-bp-top" aria-hidden="true">
                          <span className="m-bp-route mono" translate="no">
                            <strong>{card.origin}</strong>
                            <span className="m-bp-line">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" />
                              </svg>
                            </span>
                            <strong>{card.destination}</strong>
                          </span>
                          <span className="m-bp-trip">{card.tripLabel}</span>
                        </span>
                        <span className="today-deals-place">
                          <strong>{card.city}</strong>
                          {card.country && <small className="muted">{card.country}</small>}
                        </span>
                        <span className="today-deals-route muted">
                          {card.routeLabel} · {card.cabinLabel} · {card.tripLabel}
                        </span>
                        <span className="today-deals-price">{card.priceLabel}</span>
                        <span className="today-deals-date">
                          <span className="visually-hidden">Data: </span>
                          {card.dateLabel}
                        </span>
                        {estimate && (
                          <span className="today-deals-miles" title={estimate.basis}>Equilíbrio estimado: {estimate.label}</span>
                        )}
                        {card.milesLabel && <span className="today-deals-upgrade">{card.milesLabel}</span>}
                        {card.upgradeLabel && <span className="today-deals-upgrade">{card.upgradeLabel}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {synthetic && (
                <p className="today-deals-note muted">Preços de demonstração: ainda não são tarifas reais.</p>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
