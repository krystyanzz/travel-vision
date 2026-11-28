"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType } from "react";
import {
  readRememberedOrigin,
  routeMapDefaultOrigin,
  routeMapErrorMessage,
  routeMapOriginParam,
  routeMapRecoveryOrigin,
  type MetroOrigins,
} from "@/components/exploreState";
import { duration } from "@/components/format";
import type { GlobePoint, RouteGlobe as RouteGlobeComponent } from "@/components/RouteGlobe";
import type { AirportInfo } from "@/core/airportsDb";
import type { RouteMapResult } from "@/core/routes/registry";

/** O pedaço do globo não baixou (rede instável ou aba aberta durante uma atualização do site). */
function RouteGlobeUnavailable() {
  return (
    <div className="globe-wrap xp-globe-loading xp-map-error" role="alert">
      <p>Não foi possível carregar o mapa. A lista de destinos continua funcionando.</p>
      <button type="button" className="btn btn-secondary xp-retry-btn" onClick={() => window.location.reload()}>
        Recarregar a página
      </button>
    </div>
  );
}

// d3-geo + world-atlas só baixam quando a malha é aberta; o globo é desenhado só no navegador.
const loadRouteGlobe = () => import("@/components/RouteGlobe");
const RouteGlobe = dynamic(
  () =>
    loadRouteGlobe()
      .then((m): ComponentType<ComponentProps<typeof RouteGlobeComponent>> => m.RouteGlobe)
      .catch(() => RouteGlobeUnavailable),
  {
    ssr: false,
    loading: () => (
      <div className="globe-wrap xp-globe-loading">
        <p className="muted" role="status">
          Carregando mapa…
        </p>
      </div>
    ),
  },
);

/** Sem ?de= e sem origem buscada antes, a malha abre em Vitória (comportamento anterior). */
const FALLBACK_MAP_ORIGIN = "VIX";

const DAY_LABEL: Record<string, string> = { sun: "D", mon: "S", tue: "T", wed: "Q", thu: "Q", fri: "S", sat: "S" };
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const regionNames = typeof Intl !== "undefined" ? new Intl.DisplayNames(["pt-BR"], { type: "region" }) : null;
const country = (code: string) => regionNames?.of(code) ?? code;

type Scope = "todos" | "nacional" | "internacional";

const DEFAULT_MAP_AIRPORTS: AirportInfo[] = [
  { iata: "GRU", name: "Guarulhos International Airport", city: "São Paulo", country: "BR", lat: -23.43, lon: -46.47, size: 3 },
  { iata: "CGH", name: "Aeroporto de Congonhas", city: "São Paulo", country: "BR", lat: -23.62, lon: -46.65, size: 3 },
  { iata: "VCP", name: "Viracopos International Airport", city: "Campinas", country: "BR", lat: -23.0, lon: -47.13, size: 3 },
  { iata: "GIG", name: "Galeão International Airport", city: "Rio de Janeiro", country: "BR", lat: -22.81, lon: -43.25, size: 3 },
  { iata: "SDU", name: "Aeroporto Santos Dumont", city: "Rio de Janeiro", country: "BR", lat: -22.91, lon: -43.16, size: 3 },
  { iata: "BSB", name: "Aeroporto Internacional de Brasília", city: "Brasília", country: "BR", lat: -15.87, lon: -47.92, size: 3 },
  { iata: "CNF", name: "Aeroporto Internacional de Confins", city: "Belo Horizonte", country: "BR", lat: -19.62, lon: -43.97, size: 3 },
  { iata: "VIX", name: "Aeroporto de Vitória — Eurico de Aguiar Salles", city: "Vitória", country: "BR", lat: -20.25, lon: -40.28, size: 2 },
  { iata: "SSA", name: "Aeroporto Internacional de Salvador", city: "Salvador", country: "BR", lat: -12.91, lon: -38.33, size: 3 },
  { iata: "REC", name: "Aeroporto Internacional do Recife", city: "Recife", country: "BR", lat: -8.12, lon: -34.92, size: 3 },
  { iata: "FOR", name: "Aeroporto Internacional de Fortaleza", city: "Fortaleza", country: "BR", lat: -3.77, lon: -38.53, size: 3 },
  { iata: "POA", name: "Aeroporto Internacional Salgado Filho", city: "Porto Alegre", country: "BR", lat: -29.99, lon: -51.17, size: 3 },
  { iata: "CWB", name: "Aeroporto Internacional Afonso Pena", city: "Curitiba", country: "BR", lat: -25.52, lon: -49.17, size: 3 },
  { iata: "FLN", name: "Aeroporto Internacional Hercílio Luz", city: "Florianópolis", country: "BR", lat: -27.67, lon: -48.55, size: 2 },
  { iata: "LIS", name: "Humberto Delgado Airport", city: "Lisboa", country: "PT", lat: 38.77, lon: -9.13, size: 3 },
  { iata: "MAD", name: "Adolfo Suárez Madrid-Barajas Airport", city: "Madri", country: "ES", lat: 40.47, lon: -3.56, size: 3 },
  { iata: "MIA", name: "Miami International Airport", city: "Miami", country: "US", lat: 25.79, lon: -80.29, size: 3 },
];

function AirportPicker({ value, onPick }: { value: string; onPick: (iata: string) => void }) {
  const [q, setQ] = useState(value);
  const [dirty, setDirty] = useState(false);
  const [options, setOptions] = useState<AirportInfo[]>(DEFAULT_MAP_AIRPORTS);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setQ(value);
    setDirty(false);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    if (!dirty || q.trim().length < 2) {
      const nq = q.trim().toLowerCase();
      setOptions(
        !dirty || !nq
          ? DEFAULT_MAP_AIRPORTS
          : DEFAULT_MAP_AIRPORTS.filter(
              (a) => a.iata.toLowerCase().includes(nq) || a.city.toLowerCase().includes(nq) || a.name.toLowerCase().includes(nq),
            ),
      );
      return;
    }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/aeroportos?tipo=aeroporto&q=${encodeURIComponent(q)}`);
      if (res.ok) setOptions(await res.json());
    }, 120);
    return () => clearTimeout(t);
  }, [q, open, dirty]);

  return (
    <div className="field picker">
      <label htmlFor="map-origin">Aeroporto de origem</label>
      <div className={`place-input-wrap${open ? " is-open" : ""}`}>
        <input
          id="map-origin"
          className="input place-input"
          value={q}
          placeholder="Selecione ou digite o aeroporto"
          autoComplete="off"
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls="map-origin-list"
          onFocus={(e) => {
            setOpen(true);
            e.currentTarget.select();
          }}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setQ(e.target.value);
            setDirty(true);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && options[0]) {
              onPick(options[0].iata);
              setOpen(false);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        <button
          type="button"
          className="place-chevron"
          tabIndex={-1}
          aria-label={open ? "Fechar lista de aeroportos" : "Abrir lista de aeroportos"}
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      {open && options.length > 0 && (
        <ul id="map-origin-list" className="picker-list" role="listbox">
          {options.map((a) => (
            <li key={a.iata} role="option" aria-selected={a.iata === value}>
              <button
                type="button"
                className={a.iata === value ? "is-selected" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick(a.iata);
                  setOpen(false);
                }}
              >
                <span className="place-opt-code mono">{a.iata}</span>
                <span className="place-opt-name">
                  {a.city} — {a.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RouteMapClient({ metroOrigins }: { metroOrigins: MetroOrigins }) {
  const params = useSearchParams();
  // ?de=GRU vem dos hubs da Home e da busca; sem ele, a origem sai da última busca (lida em efeito)
  const [origin, setOrigin] = useState<string | null>(() => routeMapOriginParam(params.get("de")));
  // origem tirada da memória do navegador (não escolhida pelo cliente nesta tela)
  const originFromMemoryRef = useRef(false);
  const pickOrigin = (iata: string) => {
    originFromMemoryRef.current = false;
    setOrigin(iata);
  };
  // ?conexoes=1 vem do "veja as conexões" da busca: quem sai do interior precisa ver as conexões já ligadas
  const [connections, setConnections] = useState(params.get("conexoes") === "1");
  const [data, setData] = useState<RouteMapResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; canRetry: boolean } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [airlineFilter, setAirlineFilter] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<Scope>("todos");
  const [mode, setMode] = useState<"globo" | "mapa">("globo");

  // Este componente só monta quando a seção abre: já baixa o globo junto com as rotas
  useEffect(() => {
    loadRouteGlobe().catch(() => {});
    if (origin === null) {
      // SAO/RIO/BHZ (código de cidade) vira o aeroporto principal: a malha só conhece aeroportos
      const remembered = readRememberedOrigin();
      originFromMemoryRef.current = remembered !== null;
      setOrigin(routeMapDefaultOrigin(remembered, metroOrigins, FALLBACK_MAP_ORIGIN));
    }
    // só na abertura da seção
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!origin) return;
    const controller = new AbortController();
    setSelected(null);
    setAirlineFilter(new Set());
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/rotas?de=${origin}${connections ? "&conexoes=1" : ""}`, { signal: controller.signal });
        const body = res.ok ? ((await res.json()) as RouteMapResult) : null;
        if (controller.signal.aborted) return;
        if (body) {
          setData(body);
          return;
        }
        const recovery = routeMapRecoveryOrigin({
          status: res.status,
          origin,
          fromMemory: originFromMemoryRef.current,
          fallback: FALLBACK_MAP_ORIGIN,
        });
        if (recovery) {
          // código lembrado que a malha não conhece: abre no padrão em vez de culpar o cliente
          originFromMemoryRef.current = false;
          setOrigin(recovery);
          return;
        }
        const retryAfter = res.headers.get("Retry-After");
        // a malha anterior é de outro aeroporto: não fica na tela com a origem nova no seletor
        setData(null);
        setError(routeMapErrorMessage(res.status, retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null));
      } catch {
        if (controller.signal.aborted) return;
        setData(null);
        setError(routeMapErrorMessage(0));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [origin, connections, retryCount]);

  const inScope = useCallback(
    (a: AirportInfo) => scope === "todos" || (scope === "nacional") === (a.country === data?.origin.country),
    [scope, data],
  );

  const direct = useMemo(
    () =>
      (data?.destinations ?? []).filter(
        (d) => inScope(d.airport) && (airlineFilter.size === 0 || d.airlines.some((a) => airlineFilter.has(a.code))),
      ),
    [data, inScope, airlineFilter],
  );
  const oneStop = useMemo(() => (data?.oneStop ?? []).filter((d) => inScope(d.airport)), [data, inScope]);

  const airlineTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of data?.destinations ?? []) for (const a of d.airlines) m.set(a.code, (m.get(a.code) ?? 0) + a.weekly);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [data]);

  const sel = direct.find((d) => d.iata === selected) ?? null;
  const selConn = !sel ? oneStop.find((d) => d.iata === selected) ?? null : null;
  const totalWeekly = direct.reduce((s, d) => s + d.weekly, 0);
  const countries = new Set(direct.map((d) => d.airport.country)).size;

  const directPoints: GlobePoint[] = direct.map((d) => ({ iata: d.iata, lat: d.airport.lat, lon: d.airport.lon, weight: d.weekly }));
  const connPoints: GlobePoint[] = oneStop.map((d) => ({ iata: d.iata, lat: d.airport.lat, lon: d.airport.lon, weight: 0, via: d.via[0]?.hub }));
  const hubs = (data?.hubs ?? []).flatMap((h) => {
    const d = data?.destinations.find((x) => x.iata === h);
    return d ? [{ iata: h, lat: d.airport.lat, lon: d.airport.lon }] : [];
  });

  return (
    <div className="map-layout">
      <aside className="card map-panel" aria-label="Filtros do mapa">
        <AirportPicker value={origin ?? ""} onPick={pickOrigin} />

        {data && (
          <div className="map-stats">
            <div>
              <span className="stat num">{direct.length}</span>
              <span className="muted">destinos diretos</span>
            </div>
            <div>
              <span className="stat num">{totalWeekly}</span>
              <span className="muted">voos/semana</span>
            </div>
            <div>
              <span className="stat num">{countries}</span>
              <span className="muted">{countries === 1 ? "país" : "países"}</span>
            </div>
          </div>
        )}

        <fieldset className="segmented">
          <legend className="visually-hidden">Destinos</legend>
          {(["todos", "nacional", "internacional"] as Scope[]).map((s) => (
            <label key={s} className={scope === s ? "is-on" : ""}>
              <input type="radio" name="scope" checked={scope === s} onChange={() => setScope(s)} />
              {s === "todos" ? "Todos" : s === "nacional" ? "Nacionais" : "Internacionais"}
            </label>
          ))}
        </fieldset>

        <label className="check">
          <input type="checkbox" checked={connections} onChange={(e) => setConnections(e.target.checked)} />
          Mostrar destinos com 1 conexão
        </label>

        <fieldset className="segmented">
          <legend className="visually-hidden">Visualização</legend>
          {(["globo", "mapa"] as const).map((m) => (
            <label key={m} className={mode === m ? "is-on" : ""}>
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
              {m === "globo" ? "Globo" : "Mapa plano"}
            </label>
          ))}
        </fieldset>

        {airlineTotals.length > 0 && (
          <div className="filters">
            <fieldset>
              <legend>Companhias</legend>
              {airlineTotals.map(([code, weekly]) => (
                <label key={code} className="check">
                  <input
                    type="checkbox"
                    checked={airlineFilter.has(code)}
                    onChange={() => {
                      const n = new Set(airlineFilter);
                      if (n.has(code)) n.delete(code);
                      else n.add(code);
                      setAirlineFilter(n);
                    }}
                  />
                  <span>
                    {data?.airlines[code] ?? code} <span className="muted">· {weekly}/sem</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
        )}
      </aside>

      <section className="map-main" aria-busy={loading}>
        {error && (
          <div className="notice notice-warning" role="alert">
            <span>{error.message}</span>
            {error.canRetry ? (
              <button type="button" className="btn btn-secondary xp-retry-btn" onClick={() => setRetryCount((n) => n + 1)}>
                Tentar novamente
              </button>
            ) : null}
          </div>
        )}
        {data && (
          <RouteGlobe
            origin={{ iata: data.origin.iata, lat: data.origin.lat, lon: data.origin.lon }}
            direct={directPoints}
            oneStop={connections ? connPoints : []}
            hubs={hubs}
            selected={selected}
            mode={mode}
            onSelect={setSelected}
          />
        )}
        {loading && <p className="muted map-loading">Carregando rotas…</p>}
        {data && (
          <p className="map-legend muted">
            <span className="legend-line" /> voo direto (espessura = frequência)
            {connections && (
              <>
                <span className="legend-line is-connection" /> com 1 conexão via {data.hubs.join(", ") || "—"}
              </>
            )}
            <span className="map-source">
              {data.attribution} · aeroportos: OurAirports · mapa: Natural Earth · estados: IBGE
              {data.partial ? " · dados parciais: algumas rotas podem não aparecer" : ""}
            </span>
          </p>
        )}

        {sel && data && (
          <article className="card dest-card">
            <div className="dest-head">
              <div>
                <span className="eyebrow">
                  {data.origin.iata} → {sel.iata}
                </span>
                <h2>
                  {sel.airport.city}
                  <span className="muted"> · {country(sel.airport.country)}</span>
                </h2>
                <p className="muted">{sel.airport.name}</p>
              </div>
              <div className="row-actions">
                <Link className="btn btn-primary btn-sm" href={`/busca?de=${data.origin.iata}&para=${sel.iata}`}>
                  Ver preços
                </Link>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => pickOrigin(sel.iata)}>
                  Explorar a partir de {sel.iata}
                </button>
              </div>
            </div>
            <div className="result-row">
              <div>
                <span className="label">Voos por semana</span>
                <span className="stat num">{sel.weekly}</span>
              </div>
              <div>
                <span className="label">Duração</span>
                <span className="stat num">{sel.minDurationMin ? duration(sel.minDurationMin) : "—"}</span>
              </div>
              <div>
                <span className="label">Companhias</span>
                <span className="stat num">{sel.airlines.length}</span>
              </div>
            </div>
            <div className="table-wrap" style={{ marginTop: "var(--space-4)" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Voo</th>
                    <th>Companhia</th>
                    <th>Partida</th>
                    <th>Chegada</th>
                    <th>Dias</th>
                  </tr>
                </thead>
                <tbody>
                  {sel.departures.slice(0, 12).map((f) => (
                    <tr key={`${f.flight}-${f.depTime}-${f.days.join()}`}>
                      <td className="num">{f.flight}</td>
                      <td>{data.airlines[f.airline] ?? f.airline}</td>
                      <td className="num">{f.depTime}</td>
                      <td className="num">{f.arrTime}</td>
                      <td>
                        <span className="days">
                          {WEEK.map((d) => (
                            <span key={d} className={f.days.includes(d) ? "on" : ""} aria-hidden="true">
                              {DAY_LABEL[d]}
                            </span>
                          ))}
                          <span className="visually-hidden">{f.days.length} dias por semana</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </article>
        )}

        {selConn && data && (
          <article className="card dest-card">
            <div className="dest-head">
              <div>
                <span className="eyebrow">
                  {data.origin.iata} → {selConn.via.map((v) => v.hub).join(" ou ")} → {selConn.iata}
                </span>
                <h2>
                  {selConn.airport.city}
                  <span className="muted"> · {country(selConn.airport.country)}</span>
                </h2>
                <p className="muted">
                  Sem voo direto. Com uma conexão em {selConn.via.map((v) => v.hub).join(" ou ")}
                  {selConn.minFlyingMin ? `, cerca de ${duration(selConn.minFlyingMin)} de voo, sem contar a espera.` : "."}
                </p>
              </div>
              <Link className="btn btn-primary btn-sm" href={`/busca?de=${data.origin.iata}&para=${selConn.iata}`}>
                Ver preços
              </Link>
            </div>
          </article>
        )}

        {data && (
          <div className="card">
            <h3>Destinos diretos</h3>
            <div className="dest-list">
              {direct.map((d) => (
                <button key={d.iata} type="button" className={`dest-row ${selected === d.iata ? "is-on" : ""}`} onClick={() => setSelected(d.iata)}>
                  <span className="picker-code">{d.iata}</span>
                  <span className="dest-name">
                    {d.airport.city} <span className="muted">· {country(d.airport.country)}</span>
                  </span>
                  <span className="num muted">{d.weekly}/sem</span>
                  <span className="dest-bar" style={{ width: `${(d.weekly / (direct[0]?.weekly || 1)) * 100}%` }} aria-hidden="true" />
                </button>
              ))}
              {direct.length === 0 && <p className="muted">Nenhum destino com esses filtros.</p>}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
