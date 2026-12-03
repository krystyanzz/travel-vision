import type { Metadata } from "next";
import { Suspense } from "react";
import { ExploreMonitorClient } from "@/components/ExploreMonitorClient";
import { LazyDetails } from "@/components/LazyDetails";
import { PartnerExplorer } from "@/components/PartnerExplorer";
import { metroOriginsFrom } from "@/components/exploreState";
import { METRO_AREAS } from "@/core/airportsDb";
import { RouteMapClient } from "./RouteMapClient";
import "./explore-monitor.css";

// Montado no servidor: o navegador recebe só "SAO → GRU" etc., não a base de aeroportos inteira.
const METRO_ORIGINS = metroOriginsFrom(METRO_AREAS);

export const metadata: Metadata = {
  title: "Explorar destinos",
  description:
    "Veja para onde voar saindo da sua cidade: preços em dinheiro, faixas típicas em milhas e quando vale usar seus pontos, com alertas no Telegram.",
  alternates: { canonical: "/explorar" },
};

function ExploreSkeleton() {
  return (
    <div className="tv-explore-shell" style={{ minHeight: "100svh" }} aria-busy="true">
      <div className="page-bar">
        <div className="page-bar-left">
          <h1>Explorar destinos</h1>
        </div>
      </div>
      <div className="panel tv-empty-cell" role="status">
        Carregando monitor de ofertas…
      </div>
    </div>
  );
}

export default function ExplorePage() {
  return (
    <div className="page explore-page">
      <div className="container">
        <Suspense fallback={<ExploreSkeleton />}>
          <ExploreMonitorClient metroOrigins={METRO_ORIGINS} />
        </Suspense>

        <LazyDetails
          id="mapa"
          headingId="mapa-heading"
          className="explore-sub-section"
          summaryClassName="explore-sub-head"
          openOnOriginQueryParam
          summary={
            <>
              <h2 id="mapa-heading">Malha aérea e destinos diretos</h2>
              <p className="muted">
                Voos diretos e conexões de cada aeroporto, frequência semanal e companhias operadoras.
              </p>
            </>
          }
        >
          <Suspense fallback={<p className="muted">Carregando malha aérea…</p>}>
            <RouteMapClient metroOrigins={METRO_ORIGINS} />
          </Suspense>
        </LazyDetails>

        <LazyDetails
          id="parceiros"
          headingId="parceiros-heading"
          className="explore-sub-section"
          summaryClassName="explore-sub-head"
          summary={
            <>
              <h2 id="parceiros-heading">Mapa de parceiros de resgate</h2>
              <p className="muted">Consulte parcerias verificadas por programa ou destino, sempre com fonte oficial.</p>
            </>
          }
        >
          <PartnerExplorer />
        </LazyDetails>
      </div>
    </div>
  );
}
