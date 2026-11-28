import type { Metadata } from "next";
import { Suspense } from "react";
import { ExploreMonitorClient } from "@/components/ExploreMonitorClient";
import { LazyDetails } from "@/components/LazyDetails";
import { PartnerExplorer } from "@/components/PartnerExplorer";
import { metroOriginsFrom, routeMapOriginParam } from "@/components/exploreState";
import { METRO_AREAS } from "@/core/airportsDb";
import { RouteMapClient } from "./RouteMapClient";
import "./explore-monitor.css";

// Montado no servidor: o navegador recebe só "SAO → GRU" etc., não a base de aeroportos inteira.
const METRO_ORIGINS = metroOriginsFrom(METRO_AREAS);

const TITLE = "Explorar destinos";
const DESCRIPTION =
  "Veja para onde voar saindo da sua cidade: preços em dinheiro, faixas típicas em milhas e quando vale usar seus pontos, com alertas no Telegram.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: `${TITLE} · Travel Vision`,
    description: DESCRIPTION,
    locale: "pt_BR",
    type: "website",
    siteName: "Travel Vision",
  },
};

export default async function ExplorePage({ searchParams }: { searchParams: Promise<{ de?: string | string[] }> }) {
  // ?de=GRU (hubs da Home, "ver conexões" da busca) abre a malha aérea já montada naquele aeroporto.
  // Sem isso, malha e parceiros só montam (e só consultam /api/rotas e /api/parceiros) ao abrir.
  const { de } = await searchParams;
  const openRouteMap = typeof de === "string" && routeMapOriginParam(de) !== null;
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
          <ExploreMonitorClient metroOrigins={METRO_ORIGINS} />
        </Suspense>

        <LazyDetails
          id="mapa"
          headingId="mapa-heading"
          className="explore-sub-section"
          summaryClassName="explore-sub-head"
          defaultOpen={openRouteMap}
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
