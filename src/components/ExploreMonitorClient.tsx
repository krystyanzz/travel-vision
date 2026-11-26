"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Cabin, ExploreResponse, FareItem, Verdict } from "@/core/contracts";
import { buildExploreSearchParams, fetchExplore, type ExploreFilters } from "@/lib/exploreApi";
import { FilterPopover } from "./ui/FilterPopover";
import { ExploreDealDrawer } from "./ExploreDealDrawer";
import {
  CABIN_LABELS,
  formatBrl,
  formatCacheAge,
  formatDuration,
  formatShortDate,
  MAX_MULTI_IATA,
  parseIataInput,
  PROGRAM_OPTIONS,
  QUICK_DESTINATIONS,
  QUICK_ORIGINS,
  verdictTone,
} from "./exploreHelpers";

const DEFAULT_EXPLORE_AIRPORTS: { code: string; name: string }[] = [
  { code: "GRU", name: "São Paulo — Guarulhos International Airport" },
  { code: "GIG", name: "Rio de Janeiro — Galeão International Airport" },
  { code: "VCP", name: "Campinas — Viracopos International Airport" },
  { code: "CGH", name: "São Paulo — Aeroporto de Congonhas" },
  { code: "SDU", name: "Rio de Janeiro — Aeroporto Santos Dumont" },
  { code: "BSB", name: "Brasília — Aeroporto Internacional de Brasília" },
  { code: "CNF", name: "Belo Horizonte — Aeroporto Internacional de Confins" },
  { code: "VIX", name: "Vitória — Eurico de Aguiar Salles" },
  { code: "SSA", name: "Salvador — Aeroporto Internacional de Salvador" },
  { code: "REC", name: "Recife — Aeroporto Internacional do Recife" },
  { code: "FOR", name: "Fortaleza — Aeroporto Internacional de Fortaleza" },
  { code: "POA", name: "Porto Alegre — Salgado Filho" },
  { code: "CWB", name: "Curitiba — Afonso Pena" },
  { code: "FLN", name: "Florianópolis — Hercílio Luz" },
  { code: "LIS", name: "Lisboa — Humberto Delgado Airport" },
  { code: "MAD", name: "Madri — Adolfo Suárez Madrid-Barajas" },
  { code: "CDG", name: "Paris — Charles de Gaulle International Airport" },
  { code: "LHR", name: "Londres — London Heathrow Airport" },
  { code: "FCO", name: "Roma — Leonardo da Vinci–Fiumicino" },
  { code: "IST", name: "Istambul — Istanbul Airport" },
  { code: "MIA", name: "Miami — Miami International Airport" },
  { code: "MCO", name: "Orlando — Orlando International Airport" },
  { code: "JFK", name: "Nova York — John F. Kennedy International Airport" },
  { code: "SCL", name: "Santiago — Arturo Merino Benítez" },
  { code: "EZE", name: "Buenos Aires — Ministro Pistarini" },
];

function AirportMultiDropdown({
  id,
  title,
  placeholder,
  quickCodes,
  selected,
  onToggle,
  onAddCustom,
  chipTestPrefix,
}: {
  id: string;
  title: string;
  placeholder: string;
  quickCodes: readonly string[];
  selected: string[];
  onToggle: (code: string) => void;
  onAddCustom: (raw: string) => void;
  chipTestPrefix: string;
}) {
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<{ code: string; name: string }[]>([]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setRemote([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/aeroportos?tipo=aeroporto&q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : []))
        .then((list: { iata: string; city: string; name: string }[]) => {
          setRemote(
            list.map((a) => ({
              code: a.iata,
              name: a.city && !a.name.toLowerCase().includes(a.city.toLowerCase()) ? `${a.city} — ${a.name}` : a.name,
            })),
          );
        })
        .catch(() => {});
    }, 110);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query]);

  const qNorm = query.trim().toLowerCase();
  const list =
    qNorm.length >= 2 && remote.length > 0
      ? remote
      : qNorm.length > 0
        ? DEFAULT_EXPLORE_AIRPORTS.filter(
            (a) => a.code.toLowerCase().includes(qNorm) || a.name.toLowerCase().includes(qNorm),
          )
        : DEFAULT_EXPLORE_AIRPORTS;

  return (
    <div className="tv-pop-body tv-pop-airports">
      <span className="tv-pop-title">{title}</span>
      <div className="tv-pop-add tv-pop-add-top">
        <label htmlFor={id} className="visually-hidden">
          {title}
        </label>
        <input
          id={id}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (list[0]) {
                onToggle(list[0].code);
                setQuery("");
              } else if (query.trim()) {
                onAddCustom(query);
                setQuery("");
              }
            }
          }}
          placeholder={placeholder}
          maxLength={32}
          spellCheck={false}
          autoComplete="off"
          className="input tv-pop-input"
        />
      </div>
      <div className="tv-pop-chips" role="group" aria-label={`${title} rápidos`}>
        {quickCodes.map((code) => {
          const active = selected.includes(code);
          return (
            <button
              key={code}
              type="button"
              className={`tv-pop-chip mono${active ? " is-active" : ""}`}
              aria-pressed={active}
              onClick={() => onToggle(code)}
              data-testid={`${chipTestPrefix}-${code}`}
              translate="no"
            >
              {code}
            </button>
          );
        })}
        {selected
          .filter((code) => !quickCodes.includes(code))
          .map((code) => (
            <button
              key={code}
              type="button"
              className="tv-pop-chip mono is-active"
              aria-label={`Remover ${code}`}
              onClick={() => onToggle(code)}
              translate="no"
            >
              {code} ×
            </button>
          ))}
      </div>
      <ul className="tv-airport-list" role="listbox" aria-label={`Lista de ${title}`}>
        {list.map((a) => {
          const active = selected.includes(a.code);
          return (
            <li key={a.code} role="option" aria-selected={active}>
              <button
                type="button"
                className={`tv-airport-row${active ? " is-selected" : ""}`}
                onClick={() => onToggle(a.code)}
              >
                <span className="tv-airport-row-text">
                  <span className="place-opt-code mono">{a.code}</span>
                  <span className="place-opt-name">{a.name}</span>
                </span>
                {active ? (
                  <svg className="tv-airport-check" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M3.5 8.5 6.5 11.5 12.5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : null}
              </button>
            </li>
          );
        })}
        {list.length === 0 ? (
          <li className="place-empty">Nenhum aeroporto encontrado para “{query.trim()}”.</li>
        ) : null}
      </ul>
    </div>
  );
}

const DEFAULT_FILTERS: ExploreFilters = {
  origins: [],
  destinations: [],
  cabin: "",
  mode: "both",
  programs: [],
  minDealScore: null,
  verdict: "",
  directOnly: false,
  userCpmCostBrl: null,
  limit: 25,
  simulateError: false,
};

const CABIN_CHOICES: { value: Cabin | ""; label: string }[] = [
  { value: "", label: "Todas as cabines" },
  { value: "economy", label: "Econômica" },
  { value: "premium_economy", label: "Premium Eco" },
  { value: "business", label: "Executiva" },
  { value: "first", label: "Primeira" },
];

const MODE_CHOICES: { value: ExploreFilters["mode"]; label: string }[] = [
  { value: "both", label: "Milhas + Dinheiro" },
  { value: "award", label: "Só Milhas" },
  { value: "cash", label: "Só Dinheiro" },
];

const VERDICT_CHOICES: { value: Verdict | ""; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "MILES", label: "VALE MILHAS" },
  { value: "CASH", label: "VALE DINHEIRO" },
  { value: "HOLD", label: "AGUARDAR" },
];

const SCORE_CHOICES: { value: number | null; label: string }[] = [
  { value: null, label: "Qualquer" },
  { value: 50, label: "≥ 50" },
  { value: 75, label: "≥ 75" },
  { value: 85, label: "≥ 85" },
];

const MODE_LABELS: Record<ExploreFilters["mode"], string> = {
  both: "Milhas + Dinheiro",
  award: "Só Milhas",
  cash: "Só Dinheiro",
};

const VERDICT_LABELS: Record<Verdict, string> = {
  MILES: "VALE MILHAS",
  CASH: "VALE DINHEIRO",
  HOLD: "AGUARDAR",
};

const compactInt = new Intl.NumberFormat("pt-BR");

function formatCompactMiles(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${compactInt.format(value)} mi`;
}

function readInitialFilters(params: URLSearchParams): ExploreFilters {
  const origins = parseIataInput(params.get("origins") ?? "");
  const destinations = parseIataInput(params.get("destinations") ?? "");
  const rawCabin = params.get("cabin") ?? "";
  const cabin = (["economy", "premium_economy", "business", "first"].includes(rawCabin) ? rawCabin : "") as Cabin | "";
  const rawMode = params.get("mode") ?? "both";
  const mode = (rawMode === "award" || rawMode === "cash" ? rawMode : "both") as ExploreFilters["mode"];
  const rawVerdict = params.get("verdict") ?? "";
  const verdict = (["MILES", "CASH", "HOLD"].includes(rawVerdict) ? rawVerdict : "") as Verdict | "";
  const minRaw = params.get("minDealScore");
  const minParsed = minRaw !== null && /^\d+$/.test(minRaw) ? Math.min(100, Number(minRaw)) : null;
  const cpmRaw = params.get("userCpmCostBrl");
  const cpmParsed =
    cpmRaw !== null && /^\d+(?:\.\d+)?$/.test(cpmRaw) && Number(cpmRaw) > 0
      ? Number(cpmRaw)
      : null;
  const programs = (params.get("programs") ?? "")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter((p) => PROGRAM_OPTIONS.some((opt) => opt.id === p));

  return {
    ...DEFAULT_FILTERS,
    origins,
    destinations,
    cabin,
    mode,
    programs,
    minDealScore: minParsed,
    verdict,
    directOnly: params.get("directOnly") === "1",
    userCpmCostBrl: cpmParsed,
    simulateError: params.get("simulateError") === "1",
  };
}

export function ExploreMonitorClient() {
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<ExploreFilters>(() => readInitialFilters(searchParams));
  const [originDraft, setOriginDraft] = useState("");
  const [destDraft, setDestDraft] = useState("");
  const [devPopoverOpen, setDevPopoverOpen] = useState(false);

  const [response, setResponse] = useState<ExploreResponse | null>(null);
  const [items, setItems] = useState<FareItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [httpError, setHttpError] = useState<{ code: string; message: string; status: number } | null>(null);
  const [selectedItem, setSelectedItem] = useState<FareItem | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const missRetryKeyRef = useRef<string | null>(null);
  const missTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const devRef = useRef<HTMLDivElement>(null);

  const loadExplore = useCallback(async (nextFilters: ExploreFilters, append = false, allowMissRetry = true) => {
    abortRef.current?.abort();
    if (missTimerRef.current) {
      clearTimeout(missTimerRef.current);
      missTimerRef.current = null;
    }
    const controller = new AbortController();
    abortRef.current = controller;

    if (append) setLoadingMore(true);
    else setLoading(true);
    setHttpError(null);

    try {
      const outcome = await fetchExplore(nextFilters, controller.signal);
      if (controller.signal.aborted) return;
      if (!outcome.ok) {
        setHttpError({ code: outcome.code, message: outcome.message, status: outcome.status });
        if (!append) {
          setItems([]);
          setResponse(null);
        }
        return;
      }
      setResponse(outcome.data);
      setItems((prev) => (append ? [...prev, ...outcome.data.items] : outcome.data.items));

      const filterKey = buildExploreSearchParams({ ...nextFilters, cursor: null }).toString();
      if (
        !append &&
        allowMissRetry &&
        outcome.data.cache.status === "miss" &&
        outcome.data.cache.refreshQueued &&
        missRetryKeyRef.current !== filterKey
      ) {
        missRetryKeyRef.current = filterKey;
        missTimerRef.current = setTimeout(() => {
          void loadExplore({ ...nextFilters, cursor: null }, false, false);
        }, 1600);
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setHttpError({ code: "PROVIDER_ERROR", message: "Erro inesperado ao carregar ofertas.", status: 0 });
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    const qs = buildExploreSearchParams({ ...filters, cursor: null, limit: undefined }).toString();
    const nextUrl = qs ? `/explorar?${qs}` : "/explorar";
    window.history.replaceState(null, "", nextUrl);
    missRetryKeyRef.current = null;
    void loadExplore({ ...filters, cursor: null }, false, true);
    return () => {
      abortRef.current?.abort();
      if (missTimerRef.current) clearTimeout(missTimerRef.current);
    };
  }, [filters, loadExplore]);

  useEffect(() => {
    if (!devPopoverOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!devRef.current?.contains(event.target as Node)) setDevPopoverOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDevPopoverOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [devPopoverOpen]);

  function toggleOrigin(code: string) {
    setFilters((prev) => ({
      ...prev,
      origins: prev.origins.includes(code)
        ? prev.origins.filter((c) => c !== code)
        : [...prev.origins, code].slice(0, MAX_MULTI_IATA),
    }));
  }

  function toggleDestination(code: string) {
    setFilters((prev) => ({
      ...prev,
      destinations: prev.destinations.includes(code)
        ? prev.destinations.filter((c) => c !== code)
        : [...prev.destinations, code].slice(0, MAX_MULTI_IATA),
    }));
  }

  function addCustomOrigins(raw = originDraft) {
    const parsed = parseIataInput(raw);
    if (!parsed.length) return;
    setFilters((prev) => ({
      ...prev,
      origins: [...new Set([...prev.origins, ...parsed])].slice(0, MAX_MULTI_IATA),
    }));
    setOriginDraft("");
  }

  function addCustomDestinations(raw = destDraft) {
    const parsed = parseIataInput(raw);
    if (!parsed.length) return;
    setFilters((prev) => ({
      ...prev,
      destinations: [...new Set([...prev.destinations, ...parsed])].slice(0, MAX_MULTI_IATA),
    }));
    setDestDraft("");
  }

  function toggleProgram(programId: string) {
    setFilters((prev) => ({
      ...prev,
      programs: prev.programs.includes(programId)
        ? prev.programs.filter((p) => p !== programId)
        : [...prev.programs, programId],
    }));
  }

  function resetFilters() {
    setOriginDraft("");
    setDestDraft("");
    setFilters((prev) => ({ ...DEFAULT_FILTERS, simulateError: prev.simulateError }));
  }

  const cache = response?.cache;
  const isValidationError = httpError?.code === "VALIDATION_ERROR";
  const isUnauthorizedError = httpError?.code === "UNAUTHORIZED";
  const isProviderError =
    (httpError !== null && !isValidationError && !isUnauthorizedError) ||
    cache?.providerStatus === "PROVIDER_ERROR";
  const isScore75Active = (filters.minDealScore ?? 0) >= 75;

  const moreFiltersCount =
    (filters.mode !== "both" ? 1 : 0) +
    (filters.verdict ? 1 : 0) +
    (filters.directOnly ? 1 : 0) +
    (filters.minDealScore !== null && filters.minDealScore !== 75 ? 1 : 0);

  // Chips ativos exibidos SOMENTE quando algum filtro está selecionado
  const activeChips: { key: string; label: string; onRemove: () => void }[] = [
    ...filters.origins.map((code) => ({
      key: `orig-${code}`,
      label: `Origem: ${code}`,
      onRemove: () => toggleOrigin(code),
    })),
    ...filters.destinations.map((code) => ({
      key: `dest-${code}`,
      label: `Destino: ${code}`,
      onRemove: () => toggleDestination(code),
    })),
    ...filters.programs.map((programId) => {
      const label = PROGRAM_OPTIONS.find((p) => p.id === programId)?.label ?? programId;
      return {
        key: `prog-${programId}`,
        label,
        onRemove: () => toggleProgram(programId),
      };
    }),
    ...(filters.cabin
      ? [
          {
            key: `cabin-${filters.cabin}`,
            label: CABIN_LABELS[filters.cabin],
            onRemove: () => setFilters((prev) => ({ ...prev, cabin: "" })),
          },
        ]
      : []),
    ...(filters.mode !== "both"
      ? [
          {
            key: `mode-${filters.mode}`,
            label: MODE_LABELS[filters.mode],
            onRemove: () => setFilters((prev) => ({ ...prev, mode: "both" })),
          },
        ]
      : []),
    ...(filters.verdict
      ? [
          {
            key: `verdict-${filters.verdict}`,
            label: VERDICT_LABELS[filters.verdict],
            onRemove: () => setFilters((prev) => ({ ...prev, verdict: "" })),
          },
        ]
      : []),
    ...(filters.minDealScore !== null
      ? [
          {
            key: `score-${filters.minDealScore}`,
            label: `Score ≥ ${filters.minDealScore}`,
            onRemove: () => setFilters((prev) => ({ ...prev, minDealScore: null })),
          },
        ]
      : []),
    ...(filters.directOnly
      ? [
          {
            key: "direct-only",
            label: "Só diretos",
            onRemove: () => setFilters((prev) => ({ ...prev, directOnly: false })),
          },
        ]
      : []),
  ];

  const showDevCorner =
    process.env.NODE_ENV !== "production" && Boolean(cache?.isSynthetic || filters.simulateError);

  return (
    <section className="tv-explore-shell" aria-label="Monitor de ofertas em milhas e dinheiro">
      {/* Cabeçalho compacto de 1 linha (altura <= 48px) */}
      <div className="page-bar">
        <div className="page-bar-left">
          <h1>Explorar destinos</h1>
          <span className="tv-meta-inline" aria-live="polite">
            <span
              className={`tv-dot ${
                isProviderError
                  ? "is-danger"
                  : isValidationError || isUnauthorizedError
                    ? "is-warn"
                    : cache?.status === "fresh"
                      ? "is-ok"
                      : "is-muted"
              }`}
              aria-hidden="true"
            />
            <span data-testid="cache-status-badge">
              {isProviderError
                ? "Erro na fonte"
                : isValidationError
                  ? "Filtro inválido"
                  : isUnauthorizedError
                    ? "Sessão necessária"
                    : cache?.status === "fresh"
                      ? "Atualizado"
                      : cache?.status === "stale"
                        ? "Revalidando"
                        : "Cache inicial"}
            </span>
            <span className="tv-meta-sep" aria-hidden="true">
              ·
            </span>
            <span className="num" data-testid="cache-age-label">
              {formatCacheAge(cache?.cacheAgeSec)}
            </span>
            <span className="tv-meta-sep" aria-hidden="true">
              ·
            </span>
            <span className="num" data-testid="results-count">
              {loading ? "Consultando…" : `${items.length} oferta${items.length === 1 ? "" : "s"}`}
            </span>
          </span>
        </div>

        <div className="page-bar-right">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadExplore({ ...filters, cursor: null }, false, false)}
            disabled={loading}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.5v2.75H10.75"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Atualizar
          </button>
        </div>
      </div>

      {/* Filter Bar Horizontal de 1 Linha com Popovers (shadcn/ui style) */}
      <div className="tv-filter-bar" role="toolbar" aria-label="Filtros de ofertas">
        {/* Origens */}
        <FilterPopover label="Origens" activeCount={filters.origins.length} testId="popover-origins">
          {() => (
            <AirportMultiDropdown
              id="origin-iata-input"
              title="Aeroportos de Origem"
              placeholder="Buscar cidade ou código (ex.: GRU, Vitória)"
              quickCodes={QUICK_ORIGINS}
              selected={filters.origins}
              onToggle={toggleOrigin}
              onAddCustom={addCustomOrigins}
              chipTestPrefix="origin-chip"
            />
          )}
        </FilterPopover>

        {/* Destinos */}
        <FilterPopover label="Destinos" activeCount={filters.destinations.length} testId="popover-destinations">
          {() => (
            <AirportMultiDropdown
              id="dest-iata-input"
              title="Aeroportos de Destino"
              placeholder="Buscar cidade ou código (ex.: LIS, Paris)"
              quickCodes={QUICK_DESTINATIONS}
              selected={filters.destinations}
              onToggle={toggleDestination}
              onAddCustom={addCustomDestinations}
              chipTestPrefix="dest-chip"
            />
          )}
        </FilterPopover>

        {/* Programas */}
        <FilterPopover label="Programas" activeCount={filters.programs.length} testId="popover-programs">
          {() => (
            <div className="tv-pop-body">
              <span className="tv-pop-title">Programas de fidelidade</span>
              <div className="tv-pop-list" role="group" aria-label="Programas">
                {PROGRAM_OPTIONS.map((program) => {
                  const checked = filters.programs.includes(program.id);
                  return (
                    <label key={program.id} className="tv-pop-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleProgram(program.id)}
                      />
                      <span>{program.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </FilterPopover>

        {/* Cabine */}
        <FilterPopover
          label="Cabine"
          activeSummary={filters.cabin ? CABIN_LABELS[filters.cabin] : null}
          testId="popover-cabin"
        >
          {(close) => (
            <div className="tv-pop-body">
              <span className="tv-pop-title">Classe da cabine</span>
              <div className="tv-pop-list" role="radiogroup" aria-label="Cabine">
                {CABIN_CHOICES.map((opt) => {
                  const selected = filters.cabin === opt.value;
                  return (
                    <button
                      key={opt.value || "all"}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`tv-pop-option${selected ? " is-selected" : ""}`}
                      onClick={() => {
                        setFilters((prev) => ({ ...prev, cabin: opt.value }));
                        close();
                      }}
                    >
                      <span>{opt.label}</span>
                      {selected ? (
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <path
                            d="M3.5 8.5 6.5 11.5 12.5 5"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </FilterPopover>

        {/* Mais filtros */}
        <FilterPopover label="Mais filtros" activeCount={moreFiltersCount} align="end" testId="popover-more">
          {() => (
            <div className="tv-pop-body tv-pop-more">
              <div className="tv-pop-group">
                <span className="tv-pop-title">Modalidade</span>
                <div className="tv-pop-seg" role="radiogroup" aria-label="Modalidade">
                  {MODE_CHOICES.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={filters.mode === opt.value}
                      className={filters.mode === opt.value ? "is-active" : ""}
                      onClick={() => setFilters((prev) => ({ ...prev, mode: opt.value }))}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tv-pop-group">
                <span className="tv-pop-title">Veredito</span>
                <div className="tv-pop-chips" role="radiogroup" aria-label="Veredito">
                  {VERDICT_CHOICES.map((opt) => (
                    <button
                      key={opt.value || "all"}
                      type="button"
                      role="radio"
                      aria-checked={filters.verdict === opt.value}
                      className={`tv-pop-chip${filters.verdict === opt.value ? " is-active" : ""}`}
                      onClick={() => setFilters((prev) => ({ ...prev, verdict: opt.value }))}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tv-pop-group">
                <span className="tv-pop-title">Deal Score mínimo</span>
                <div className="tv-pop-chips" role="radiogroup" aria-label="Deal Score mínimo">
                  {SCORE_CHOICES.map((opt) => (
                    <button
                      key={String(opt.value)}
                      type="button"
                      role="radio"
                      aria-checked={filters.minDealScore === opt.value}
                      className={`tv-pop-chip mono${filters.minDealScore === opt.value ? " is-active" : ""}`}
                      onClick={() => setFilters((prev) => ({ ...prev, minDealScore: opt.value }))}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="tv-pop-check tv-pop-divider">
                <input
                  type="checkbox"
                  checked={filters.directOnly}
                  onChange={(event) =>
                    setFilters((prev) => ({ ...prev, directOnly: event.target.checked }))
                  }
                />
                <span>Somente voos diretos</span>
              </label>
            </div>
          )}
        </FilterPopover>

        {/* Toggle rápido Deal Score >= 75 (Esmeralda quando ativo) */}
        <button
          type="button"
          className={`tv-score-toggle${isScore75Active ? " is-active" : ""}`}
          aria-pressed={isScore75Active}
          onClick={() =>
            setFilters((prev) => ({
              ...prev,
              minDealScore: (prev.minDealScore ?? 0) >= 75 ? null : 75,
            }))
          }
          data-testid="filter-score-75"
        >
          <span className="tv-score-dot" aria-hidden="true" />
          Deal Score ≥ 75
        </button>

        {activeChips.length > 0 ? (
          <button type="button" className="tv-clear-link" onClick={resetFilters}>
            Limpar
          </button>
        ) : null}
      </div>

      {/* Chips removíveis: renderizados SOMENTE quando há filtro selecionado */}
      {activeChips.length > 0 ? (
        <div className="tv-active-chips" aria-label="Filtros ativos">
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="tv-active-chip"
              onClick={chip.onRemove}
              aria-label={`Remover filtro ${chip.label}`}
            >
              <span>{chip.label}</span>
              <span className="tv-chip-x" aria-hidden="true">
                ×
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Banner de Validação / Sessão */}
      {isValidationError || isUnauthorizedError ? (
        <div className="notice notice-warning" role="alert" data-testid="filter-error-banner">
          <div>
            <strong>{isValidationError ? "Confira os filtros informados" : "Autenticação necessária"}</strong>
            <span style={{ marginLeft: 8 }}>{httpError?.message}</span>
          </div>
          {isValidationError ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
              Limpar filtros
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Banner Explícito de PROVIDER_ERROR */}
      {isProviderError ? (
        <div className="tv-error-banner" role="alert" data-testid="provider-error-banner">
          <div>
            <strong>Falha na fonte de dados (PROVIDER_ERROR)</strong>
            <p>
              {httpError?.message ??
                cache?.errorMessage ??
                "Um ou mais provedores estão temporariamente indisponíveis. O cache válido é preservado automaticamente."}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setFilters((prev) => ({ ...prev, simulateError: false }))}
          >
            Tentar novamente
          </button>
        </div>
      ) : null}

      {/* Tabela Densa Profissional (Kiwi Orbit + Geist Mono) */}
      <div className="tv-table-shell">
        <div className="table-wrap">
          <table className="table tv-explore-table" data-testid="explore-table">
            <thead>
              <tr>
                <th>Rota &amp; Data</th>
                <th>Cabine &amp; Programa</th>
                <th>Milhas vs. Dinheiro</th>
                <th>Veredito &amp; CPM</th>
                <th>Score</th>
                <th className="tv-col-action">
                  <span className="visually-hidden">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="tv-empty-cell">
                    Carregando ofertas em cache…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="tv-empty-cell">
                    Nenhuma oferta encontrada para os filtros atuais.{" "}
                    <button type="button" className="tv-link-btn" onClick={resetFilters}>
                      Limpar filtros
                    </button>
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isAward = item.kind === "award";
                  const cashVal = isAward ? item.pricing.cashReferenceBrl : item.pricing.cashBrl;
                  const isEmeraldScore = item.dealScore.total >= 75;
                  return (
                    <tr
                      key={`${item.id}-${item.providerId}`}
                      className="tv-offer-row"
                      data-testid="explore-offer-row"
                    >
                      <td data-label="Rota & Data">
                        <div className="tv-route-line">
                          <span className="tv-route-code mono" translate="no">
                            {item.origin} → {item.destination}
                          </span>
                          <span className="tv-route-date mono">{formatShortDate(item.departDate)}</span>
                        </div>
                        <div className="tv-cell-sub">
                          <span className="mono" translate="no">
                            {item.flightNumbers[0] ?? item.operatingCarriers[0] ?? "Voo"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {item.stops === 0
                              ? "Direto"
                              : item.stops != null
                                ? `${item.stops} parada${item.stops > 1 ? "s" : ""}`
                                : "Escalas n/d"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="mono">{formatDuration(item.durationMin)}</span>
                        </div>
                      </td>

                      <td data-label="Cabine & Programa">
                        <div className="tv-cabin-line">
                          <span className="tv-cabin-name">{CABIN_LABELS[item.cabin]}</span>
                          <span className="tv-program-tag">
                            {isAward ? item.programName ?? item.program ?? "Milhas" : "Dinheiro"}
                          </span>
                        </div>
                        <div className="tv-cell-sub mono">
                          {item.seatsAvailable != null
                            ? `${item.seatsAvailable} assento${item.seatsAvailable === 1 ? "" : "s"}`
                            : "Em cache"}
                        </div>
                      </td>

                      <td data-label="Milhas vs. Dinheiro">
                        {isAward ? (
                          <div className="tv-price-stack">
                            <div className="tv-price-line mono">
                              <strong className="tv-miles-main">{formatCompactMiles(item.pricing.miles)}</strong>
                              <span className="tv-taxes-sub">+ {formatBrl(item.pricing.taxesBrl, true)}</span>
                            </div>
                            <div className="tv-cell-sub mono">
                              Ref. dinheiro {formatBrl(cashVal, true)}
                            </div>
                          </div>
                        ) : (
                          <div className="tv-price-stack">
                            <div className="tv-price-line mono">
                              <strong className="tv-cash-main">{formatBrl(cashVal, true)}</strong>
                            </div>
                            <div className="tv-cell-sub">Tarifa paga</div>
                          </div>
                        )}
                      </td>

                      <td data-label="Veredito & CPM">
                        <div className="tv-verdict-stack">
                          <span
                            className={`tv-verdict-pill is-${verdictTone(item.cpm.verdict)}`}
                            data-testid="verdict-badge"
                          >
                            {item.cpm.verdictLabelPtBr}
                          </span>
                          {item.cpm.achievedBrl != null ? (
                            <span className="tv-cpm-tag mono">
                              {formatBrl(item.cpm.achievedBrl)}/1k
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td data-label="Deal Score">
                        <div className="tv-score-inline" title={`${item.dealScore.total}/100 · ${item.dealScore.label}`}>
                          <span
                            className={`tv-score-badge mono${isEmeraldScore ? " is-emerald" : ""}`}
                            data-testid="deal-score-value"
                          >
                            {item.dealScore.total}
                          </span>
                          <span className="tv-score-tier">{item.dealScore.label}</span>
                        </div>
                      </td>

                      <td className="tv-col-action" data-label="Simular">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm tv-inspect-btn"
                          onClick={() => setSelectedItem(item)}
                          data-testid="open-drawer-btn"
                        >
                          Simular
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {response?.pagination.hasMore && response.pagination.nextCursor ? (
          <div className="tv-load-more">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loadingMore}
              onClick={() =>
                void loadExplore({ ...filters, cursor: response.pagination.nextCursor }, true, false)
              }
            >
              {loadingMore ? "Carregando…" : "Carregar mais ofertas"}
            </button>
          </div>
        ) : null}
      </div>

      {/* Drawer Lateral com Histórico + Slider CPM + Alerta Telegram */}
      <ExploreDealDrawer
        item={selectedItem}
        initialPointCost={filters.userCpmCostBrl}
        onClose={() => setSelectedItem(null)}
      />

      {/* Badge discreto de ambiente de desenvolvimento (canto inferior direito) */}
      {showDevCorner ? (
        <div className="tv-dev-corner" ref={devRef}>
          {devPopoverOpen ? (
            <div className="tv-dev-popover" role="dialog" aria-label="Diagnóstico de desenvolvimento">
              <div className="tv-dev-head">
                <span className="mono">DEV · PROVIDER_MODE=mock</span>
                <button
                  type="button"
                  className="tv-dev-close"
                  onClick={() => setDevPopoverOpen(false)}
                  aria-label="Fechar painel dev"
                >
                  ×
                </button>
              </div>
              <p className="tv-dev-note">
                Dados sintéticos locais para testes de interface. O modo mock é bloqueado em produção.
              </p>
              <button
                type="button"
                className={`btn btn-sm ${filters.simulateError ? "btn-primary" : "btn-secondary"}`}
                onClick={() =>
                  setFilters((prev) => ({ ...prev, simulateError: !prev.simulateError }))
                }
                data-testid="toggle-simulate-error"
              >
                {filters.simulateError ? "Desativar PROVIDER_ERROR" : "Simular PROVIDER_ERROR"}
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className={`tv-dev-trigger mono${filters.simulateError ? " is-err" : ""}`}
            onClick={() => setDevPopoverOpen((prev) => !prev)}
            aria-expanded={devPopoverOpen}
            aria-haspopup="dialog"
            title="Ambiente de demonstração (somente desenvolvimento)"
          >
            <span className="tv-dev-dot" aria-hidden="true" />
            {filters.simulateError ? "Mock · Erro" : "Dev · Mock"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
