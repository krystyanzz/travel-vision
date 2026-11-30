"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Cabin } from "@/core/contracts";
import { estimateSweetSpotCost, findSweetSpots, SWEET_SPOTS, type SweetSpotMatch } from "@/core/miles/sweetSpots";
import { CABIN_LABELS, formatBrl } from "./exploreHelpers";
import { simulatorHref } from "./simulatorScenario";

const milesFormatter = new Intl.NumberFormat("pt-BR");
const PRICING_LABELS = { fixed_chart: "Tabela fixa", distance_chart: "Tabela por distância", dynamic: "Tarifa dinâmica" } as const;

interface SweetSpotsPanelProps {
  origins: string[];
  destinations: string[];
  cabin: Cabin | "";
  programs: string[];
  maxMiles: number | null;
  userCpmCostBrl: number | null;
  /** Abre e destaca o painel (ex.: busca premium sem fonte de milhas ao vivo). */
  emphasis?: boolean;
  onCreateAlert?: () => void;
}

export const SWEET_SPOTS_ANCHOR = "tabelas-referencia";

function SweetSpotCard({ match, userCpmCostBrl, onCreateAlert }: {
  match: SweetSpotMatch; userCpmCostBrl: number | null; onCreateAlert?: () => void;
}) {
  const { spot, originMatch } = match;
  const cost = estimateSweetSpotCost(spot, userCpmCostBrl);
  const hubs = spot.corridor.origins.slice(0, 4).join(" · ") + (spot.corridor.origins.length > 4 ? " +" : "");
  return (
    <li className="tv-ref-card" data-testid="sweet-spot-card">
      <div className="tv-ref-card-head">
        <span className={`tv-cabin-badge is-${spot.cabin}`}>{CABIN_LABELS[spot.cabin]}</span>
        <span className="tv-program-tag">{spot.programName}</span>
        <span className="tv-ref-pricing">{PRICING_LABELS[spot.pricing]}</span>
      </div>
      <h3 className="tv-ref-route">
        <span>{spot.corridor.label}</span>
        <span className="tv-ref-codes mono" translate="no">
          {hubs} → {spot.corridor.destinations.join(" · ")}
        </span>
      </h3>
      <p className="tv-ref-miles mono">
        <strong>
          {milesFormatter.format(spot.typicalMilesFrom)}–{milesFormatter.format(spot.typicalMilesTo)} mi
        </strong>
        <span className="tv-ref-estimate-tag">Faixa estimada · sem assento garantido</span>
        <span className="tv-taxes-sub">+ ≈ {formatBrl(spot.estimatedTaxesBrl, true)} taxas</span>
      </p>
      <p className="tv-ref-cost">
        ≈ {formatBrl(cost.fromBrl, true)} a {formatBrl(cost.toBrl, true)}{" "}
        <span className="muted">
          {cost.basis === "user"
            ? `no seu milheiro (${formatBrl(cost.cpmBrl)})`
            : `no milheiro de referência (${formatBrl(cost.cpmBrl)})`}
        </span>
      </p>
      {originMatch === "positioning" ? (
        <p className="tv-ref-note">Saída pelos hubs {hubs}: some um trecho de posicionamento.</p>
      ) : null}
      <p className="tv-ref-highlight muted">{spot.highlight}</p>
      <div className="tv-ref-transfers" aria-label="Caminhos de transferência no Brasil">
        {spot.transferPartnersBr.length ? (
          spot.transferPartnersBr.map((path) => (
            <span key={path.from} className="tv-ref-transfer">
              {path.label} {path.ratio ?? "· conferir paridade"}
            </span>
          ))
        ) : (
          <span className="tv-ref-transfer is-muted">Sem banco brasileiro parceiro direto</span>
        )}
      </div>
      <div className="tv-ref-actions">
        <a className="tv-ref-link" href={spot.officialSourceUrl} target="_blank" rel="noopener noreferrer">
          Fonte oficial ↗
        </a>
        {/* Abre o Simulador com esta faixa típica preenchida (editável); leva o milheiro só se for o do cliente */}
        <Link
          className="tv-ref-link"
          href={simulatorHref(spot, cost.basis === "user" ? cost.cpmBrl : null)}
          aria-label={`Simular milheiro: ${spot.programName}, ${CABIN_LABELS[spot.cabin]}, ${spot.corridor.label.replace(/\s*→\s*/g, " para ")}`}
        >
          Simular milheiro
        </Link>
        {onCreateAlert ? (
          <button type="button" className="tv-ref-link" onClick={onCreateAlert}>
            Conectar Telegram para alertas
          </button>
        ) : null}
      </div>
    </li>
  );
}

/** Tabelas oficiais de referência & sweet spots — sempre rotuladas como não sendo disponibilidade ao vivo. */
export function SweetSpotsPanel({ origins, destinations, cabin, programs, maxMiles, userCpmCostBrl, emphasis = false,
  onCreateAlert }: SweetSpotsPanelProps) {
  const [open, setOpen] = useState(emphasis);
  useEffect(() => {
    if (emphasis) setOpen(true);
  }, [emphasis]);

  const { matches, fallback } = useMemo(() => {
    const filtered = findSweetSpots({ origins, destinations, cabin, programs, maxMiles });
    if (filtered.length) return { matches: filtered, fallback: false };
    const byCabin = cabin ? findSweetSpots({ cabin }) : [];
    return { matches: byCabin.length ? byCabin : SWEET_SPOTS.map((spot) => ({ spot, originMatch: "any" as const })), fallback: true };
  }, [origins, destinations, cabin, programs, maxMiles]);

  return (
    <section
      className={`tv-ref-section${emphasis ? " is-emphasis" : ""}`}
      id={SWEET_SPOTS_ANCHOR}
      aria-labelledby="tv-ref-heading"
    >
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="tv-ref-summary">
          <span className="tv-ref-title">
            <span id="tv-ref-heading">Referências de emissão</span>
            <span className="tv-ref-count num">{matches.length}</span>
          </span>
          <span className="tv-ref-label">Faixas típicas para planejar seus pontos</span>
        </summary>
        <div className="tv-ref-body">
          <p className="tv-ref-intro muted">
            Faixas típicas por trecho só de ida, revisadas em nov/2026. Programas mudam tabelas sem aviso: confirme na fonte
            oficial antes de transferir pontos.
            {fallback ? " Nenhuma tabela casa com todos os filtros; mostrando as referências mais próximas." : ""}
          </p>
          <ul className="tv-ref-grid">
            {matches.map((match) => (
              <SweetSpotCard key={match.spot.id} match={match} userCpmCostBrl={userCpmCostBrl} onCreateAlert={onCreateAlert} />
            ))}
          </ul>
        </div>
      </details>
    </section>
  );
}
