"use client";

export interface PopularRouteItem {
  origin: string;
  destination: string;
  originCity: string;
  destinationCity: string;
  tag: string;
}

const POPULAR_ROUTES: PopularRouteItem[] = [
  { origin: "GRU", destination: "LIS", originCity: "São Paulo", destinationCity: "Lisboa", tag: "Europa · voo direto" },
  { origin: "GRU", destination: "MIA", originCity: "São Paulo", destinationCity: "Miami", tag: "EUA · alta procura" },
  { origin: "GRU", destination: "GIG", originCity: "São Paulo", destinationCity: "Rio de Janeiro", tag: "Nacional · rápido" },
  { origin: "GRU", destination: "EZE", originCity: "São Paulo", destinationCity: "Buenos Aires", tag: "América do Sul" },
  { origin: "GRU", destination: "MCO", originCity: "São Paulo", destinationCity: "Orlando", tag: "Férias em família" },
  { origin: "GIG", destination: "REC", originCity: "Rio de Janeiro", destinationCity: "Recife", tag: "Nordeste" },
];

/**
 * Atalhos editoriais (Flighty Boarding Pass) exibidos apenas no estado inicial
 * de /busca e /ferias, antes da primeira consulta, para preencher o vazio com ação útil em 1 clique.
 */
export function PopularRoutes({
  title = "Rotas mais pesquisadas",
  onSelect,
}: {
  title?: string;
  onSelect: (origin: string, destination: string) => void;
}) {
  return (
    <section className="popular-routes" aria-labelledby="popular-routes-heading">
      <div className="popular-routes-head">
        <h2 id="popular-routes-heading">{title}</h2>
        <span className="muted">Clique para preencher e buscar na hora</span>
      </div>
      <div className="popular-routes-grid">
        {POPULAR_ROUTES.map((route) => (
          <button
            key={`${route.origin}-${route.destination}`}
            type="button"
            className="popular-route-card"
            onClick={() => onSelect(route.origin, route.destination)}
          >
            <span className="m-bp-top popular-route-bp" aria-hidden="true">
              <span className="m-bp-route mono" translate="no">
                <strong>{route.origin}</strong>
                <span className="m-bp-line">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" />
                  </svg>
                </span>
                <strong>{route.destination}</strong>
              </span>
              <span className="m-bp-trip">{route.tag}</span>
            </span>
            <span className="popular-route-cities">
              <strong>{route.destinationCity}</strong>
              <span className="muted">saindo de {route.originCity}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
