import type { Metadata } from "next";
import { Suspense } from "react";
import { ExploreMonitorClient } from "@/components/ExploreMonitorClient";
import { PartnerExplorer } from "@/components/PartnerExplorer";
import { RouteMapClient } from "./RouteMapClient";
import "./explore-monitor.css";

export const metadata: Metadata = {
  title: "Explorar ofertas e destinos",
  description:
    "Compare passagens em milhas e dinheiro com cálculo de CPM em tempo real, Deal Score e alertas no Telegram.",
};

export default function ExplorePage() {
  return (
    <div className="page map-page">
      <div className="container">
        <div className="page-head">
          <span className="eyebrow">Monitor inteligente · Milhas + Dinheiro</span>
          <h1>Explorar melhores oportunidades</h1>
          <p className="muted">
            Filtre vários aeroportos ao mesmo tempo, compare milhas + taxas contra dinheiro em tempo real com Deal
            Score (0–100) e crie alertas instantâneos no Telegram.
          </p>
        </div>

        <Suspense fallback={<div className="panel">Carregando monitor de ofertas…</div>}>
          <ExploreMonitorClient />
        </Suspense>

        <div className="page-head" id="mapa" style={{ marginTop: "var(--space-8)" }}>
          <span className="eyebrow">Malha aérea</span>
          <h2>Para onde dá para voar daqui</h2>
          <p className="muted">
            Voos diretos de cada aeroporto, quantas vezes por semana e por qual companhia. Ative as conexões para ver
            até onde se chega com uma escala.
          </p>
        </div>
        <Suspense>
          <RouteMapClient />
        </Suspense>

        <div className="page-head" id="parceiros" style={{ marginTop: "var(--space-8)" }}>
          <span className="eyebrow">Mapa de parceiros</span>
          <h2>Onde suas milhas podem levar você</h2>
          <p className="muted">
            Escolha seu programa para ver em quais companhias dá para emitir, ou um destino para ver quais programas
            chegam lá. Parceria de resgate não é o mesmo que aliança: mostramos só parcerias com fonte, e dizemos qual.
          </p>
        </div>
        <PartnerExplorer />
      </div>
    </div>
  );
}
