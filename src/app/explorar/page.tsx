import type { Metadata } from "next";
import { Suspense } from "react";
import { ExploreMonitorClient } from "@/components/ExploreMonitorClient";
import { PartnerExplorer } from "@/components/PartnerExplorer";
import { RouteMapClient } from "./RouteMapClient";
import "./explore-monitor.css";

export const metadata: Metadata = {
  title: "Explorar destinos",
  description:
    "Compare passagens em milhas e dinheiro com cálculo de CPM em tempo real e alertas no Telegram.",
};

export default function ExplorePage() {
  return (
    <div className="page explore-page">
      <div className="container">
        <Suspense
          fallback={
            <div className="tv-explore-shell">
              <div className="page-bar">
                <div className="page-bar-left">
                  <h1>Explorar destinos</h1>
                </div>
              </div>
              <div className="panel tv-empty-cell">Carregando monitor de ofertas…</div>
            </div>
          }
        >
          <ExploreMonitorClient />
        </Suspense>

        <details className="explore-sub-section" id="mapa" aria-labelledby="mapa-heading">
          <summary className="explore-sub-head">
            <h2 id="mapa-heading">Malha aérea e destinos diretos</h2>
            <p className="muted">
              Voos diretos e conexões de cada aeroporto, frequência semanal e companhias operadoras.
            </p>
          </summary>
          <Suspense>
            <RouteMapClient />
          </Suspense>
        </details>

        <details className="explore-sub-section" id="parceiros" aria-labelledby="parceiros-heading">
          <summary className="explore-sub-head">
            <h2 id="parceiros-heading">Mapa de parceiros de resgate</h2>
            <p className="muted">
              Consulte parcerias verificadas por programa ou destino, sempre com fonte oficial.
            </p>
          </summary>
          <PartnerExplorer />
        </details>
      </div>
    </div>
  );
}
