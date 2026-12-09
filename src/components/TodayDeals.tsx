"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { fetchExplore } from "@/lib/exploreApi";
import { useMedia } from "./ui/Sheet";
import { useSavedMilheiro } from "./userMilheiro";
import { defaultMonitorOrigin, readRememberedOrigin, type MetroOrigins } from "./exploreState";
import { localCivilDate } from "./format";
import {
  pickTodayDeals,
  todayDealsEmptyMessage,
  todayDealsExploreHref,
  todayDealsSummary,
  type TodayDealCard,
} from "./todayDealsHelpers";

const SKELETON_CARDS = 6;

type State =
  | { status: "loading"; origin: string | null }
  | { status: "ready"; origin: string | null; cards: TodayDealCard[] }
  | { status: "error"; origin: string | null };

/**
 * Origem lembrada pela busca (mesma chave de useHomeAirport), só lida no navegador, dentro de efeito.
 * Código de cidade (SAO, RIO, BHZ) vira o aeroporto principal: /api/explore só aceita aeroporto.
 */
function rememberedOrigin(metros: MetroOrigins): string | null {
  return defaultMonitorOrigin({ urlOrigins: null, remembered: readRememberedOrigin(), metros })?.airport ?? null;
}

export function TodayDeals({ metroOrigins }: { metroOrigins: MetroOrigins }) {
  const isDesktop = useMedia("(min-width: 769px)");
  const { savedMilheiro } = useSavedMilheiro();
  const cpmRef = savedMilheiro ?? 25;
  const [state, setState] = useState<State>({ status: "loading", origin: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // `.d-home-page` fica oculta no mobile (<= 768px): evita fetch desperdiçado de 100 linhas no Neon.
    if (!isDesktop) return;
    const controller = new AbortController();
    const origin = rememberedOrigin(metroOrigins);
    setState({ status: "loading", origin });
    fetchExplore(
      {
        origins: origin ? [origin] : [],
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
    )
      .then(outcome => {
        if (controller.signal.aborted) return;
        if (!outcome.ok) return setState({ status: "error", origin });
        const now = new Date();
        const cards = pickTodayDeals(outcome.data.items, { today: localCivilDate(now), now, origin });
        setState({ status: "ready", origin, cards });
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") return;
        setState({ status: "error", origin });
      });
    return () => controller.abort();
  }, [attempt, isDesktop, metroOrigins]);

  const retry = useCallback(() => setAttempt(n => n + 1), []);
  const exploreHref = todayDealsExploreHref(state.origin);
  const synthetic = state.status === "ready" && state.cards.some(card => card.isSynthetic);

  return (
    <section className="section today-deals" aria-labelledby="today-deals-title">
      <div className="container">
        <div className="today-deals-head">
          <div>
            <span className="eyebrow">Dinheiro e milhas</span>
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
                {state.cards.map(card => (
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
                      {card.milesLabel ? (
                        <span className="today-deals-miles">{card.milesLabel}</span>
                      ) : (
                        <span className="today-deals-miles">
                          Equilíbrio: até {Math.max(1, Math.round(card.cashBrl / cpmRef))}k milhas
                        </span>
                      )}
                      {card.upgradeLabel && <span className="today-deals-upgrade">{card.upgradeLabel}</span>}
                    </Link>
                  </li>
                ))}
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
