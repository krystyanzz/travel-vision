"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { brl, brl2 } from "./format";
import {
  buildHomeBreakEvenView,
  HOME_BREAK_EVEN_EXAMPLE,
  HOME_BREAK_EVEN_MAX_CPM,
  HOME_BREAK_EVEN_MIN_CPM,
  HOME_BREAK_EVEN_PRESETS,
} from "./homeBreakEven";
import { useSavedMilheiro } from "./userMilheiro";

/**
 * Destaque interativo na página inicial: demonstra o cálculo de ponto de equilíbrio
 * em um exemplo concreto (claramente rotulado como ilustrativo) sem poluir o Hero.
 * Quando o usuário já salvou o próprio milheiro no site, usa esse valor automaticamente.
 */
export function HomeBreakEvenShowcase() {
  const { savedMilheiro } = useSavedMilheiro();
  const [customCpm, setCustomCpm] = useState<number | null>(null);
  const usingSaved = customCpm === null && savedMilheiro != null;
  const activeCpm = customCpm ?? savedMilheiro ?? HOME_BREAK_EVEN_EXAMPLE.defaultCpmBrl;
  const sliderId = useId();
  const view = buildHomeBreakEvenView(activeCpm);

  return (
    <section className="section home-breakeven-section" aria-labelledby="home-breakeven-title">
      <div className="container home-breakeven">
        <div className="home-breakeven-copy">
          <h2 id="home-breakeven-title">Ponto de equilíbrio: até quantas milhas vale emitir</h2>
          <p className="muted">
            Em qualquer oferta em dinheiro, o Travel Vision calcula o limite exato em milhas para o resgate sair mais
            barato do que pagar a tarifa. Ajuste o custo do seu milheiro ao lado e veja o limite mudar na hora.
          </p>
          <div className="home-breakeven-actions">
            <Link href="/explorar" className="btn btn-primary">
              Ver ofertas com ponto de equilíbrio →
            </Link>
            <Link href="/simulador" className="btn btn-ghost">
              Abrir simulador completo
            </Link>
          </div>
        </div>

        <div className="card home-breakeven-card">
          <div className="home-breakeven-card-head">
            <div>
              <p className="home-breakeven-route">
                {HOME_BREAK_EVEN_EXAMPLE.originCity} → {HOME_BREAK_EVEN_EXAMPLE.destinationCity}
              </p>
              <span className="muted mono home-breakeven-codes" translate="no">
                {HOME_BREAK_EVEN_EXAMPLE.origin} → {HOME_BREAK_EVEN_EXAMPLE.destination} · só ida
              </span>
            </div>
            <span className="home-breakeven-pill">Exemplo ilustrativo</span>
          </div>

          <dl className="home-breakeven-facts">
            <div>
              <dt>Tarifa em dinheiro</dt>
              <dd className="mono">{brl(HOME_BREAK_EVEN_EXAMPLE.cashBrl)}</dd>
            </div>
            <div>
              <dt>Taxas estimadas</dt>
              <dd className="mono">{brl(HOME_BREAK_EVEN_EXAMPLE.estimatedTaxesBrl)}</dd>
            </div>
          </dl>

          <div className="home-breakeven-control">
            <div className="home-breakeven-control-head">
              <label htmlFor={sliderId}>
                Seu custo do milheiro
                {usingSaved ? <span className="home-breakeven-saved-badge">Seu milheiro</span> : null}
              </label>
              <strong className="mono">{brl2(view.cpmBrl)}</strong>
            </div>
            <input
              id={sliderId}
              className="home-breakeven-slider"
              type="range"
              min={HOME_BREAK_EVEN_MIN_CPM}
              max={HOME_BREAK_EVEN_MAX_CPM}
              step={0.5}
              value={view.cpmBrl}
              onChange={(e) => setCustomCpm(Number(e.target.value))}
              aria-valuetext={`${brl2(view.cpmBrl)} por mil milhas`}
            />
            <div className="home-breakeven-presets" role="group" aria-label="Valores comuns de milheiro">
              {HOME_BREAK_EVEN_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`home-breakeven-preset${Math.abs(view.cpmBrl - preset) < 0.01 ? " is-active" : ""}`}
                  onClick={() => setCustomCpm(preset)}
                >
                  {brl2(preset)}
                </button>
              ))}
            </div>
          </div>

          <div className="home-breakeven-result" aria-live="polite">
            <span className="home-breakeven-result-kicker">Compensa usar milhas abaixo de</span>
            <p className="home-breakeven-result-value mono">
              <strong>cerca de {view.shortMilesLabel}</strong>
              <span className="muted">({view.exactMilesLabel})</span>
            </p>
            <p className="home-breakeven-result-note muted">
              Com o milheiro a {brl2(view.cpmBrl)} e taxas de {brl(HOME_BREAK_EVEN_EXAMPLE.estimatedTaxesBrl)}, acima
              desse limite vale mais pagar {brl(HOME_BREAK_EVEN_EXAMPLE.cashBrl)} em dinheiro.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
