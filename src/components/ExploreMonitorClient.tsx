"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useSearchParams } from "next/navigation";
import type { Cabin, ExploreResponse, FareItem, ProviderCapabilities } from "@/core/contracts";
import { buildExploreSearchParams, fetchExplore, type ExploreFilters } from "@/lib/exploreApi";
import { FilterPopover } from "./ui/FilterPopover";
import { ExploreDealDrawer } from "./ExploreDealDrawer";
import { SweetSpotsPanel, SWEET_SPOTS_ANCHOR } from "./SweetSpotsPanel";
import { TelegramConnectSheet, TelegramTrigger } from "./TelegramConnect";
import {
  awardEquivalent,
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
  minSeats: null,
  maxMiles: null,
  limit: 25,
  simulateError: false,
};

/** Faixa de cabines: Executiva e Primeira a 1 clique (ordem Miles-First). */
const CABIN_STRIP: { value: Cabin | ""; label: string }[] = [
  { value: "", label: "Todas" },
  { value: "business", label: "Executiva" },
  { value: "first", label: "Primeira" },
  { value: "premium_economy", label: "Premium" },
  { value: "economy", label: "Econômica" },
];

const SEAT_CHOICES: { value: number | null; label: string }[] = [
  { value: null, label: "Qualquer" },
  { value: 1, label: "1+" },
  { value: 2, label: "2+" },
  { value: 4, label: "4+" },
];

const MILES_CAPS: (number | null)[] = [null, 30_000, 60_000, 100_000, 150_000, 250_000];
const CPM_PRESETS = [15, 17.5, 20, 25];

function formatMilesCap(value: number): string {
  return value % 1000 === 0 ? `${value / 1000}k milhas` : `${compactIntFormat(value)} milhas`;
}

function compactIntFormat(value: number) {
  return new Intl.NumberFormat("pt-BR").format(value);
}

const MODE_CHOICES: { value: ExploreFilters["mode"]; label: string }[] = [
  { value: "both", label: "Milhas + Dinheiro" },
  { value: "award", label: "Só Milhas" },
  { value: "cash", label: "Só Dinheiro" },
];

const MODE_LABELS: Record<ExploreFilters["mode"], string> = {
  both: "Milhas + Dinheiro",
  award: "Só Milhas",
  cash: "Só Dinheiro",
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
  const cpmRaw = params.get("userCpmCostBrl");
  const cpmParsed =
    cpmRaw !== null && /^\d+(?:\.\d+)?$/.test(cpmRaw) && Number(cpmRaw) > 0
      ? Number(cpmRaw)
      : null;
  const seatsRaw = Number(params.get("minSeats"));
  const seatsParsed = Number.isInteger(seatsRaw) && seatsRaw >= 1 && seatsRaw <= 9 ? seatsRaw : null;
  const milesRaw = Number(params.get("maxMiles"));
  const milesParsed = Number.isInteger(milesRaw) && milesRaw > 0 ? milesRaw : null;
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
    directOnly: params.get("directOnly") === "1",
    userCpmCostBrl: cpmParsed,
    minSeats: seatsParsed,
    maxMiles: milesParsed,
    simulateError: params.get("simulateError") === "1",
  };
}

export function ExploreMonitorClient() {
  const searchParams = useSearchParams();
  const [filters, setFilters] = useState<ExploreFilters>(() => readInitialFilters(searchParams));
  const [original, setOriginal] = useState<ExploreFilters | null>(null);
  const appliedFilters = original ?? filters;
  const sheetEvents = {
    onBegin: () => setOriginal(filters),
    onCancel: () => { if (original) setFilters(original); setOriginal(null); },
    onApply: () => setOriginal(null),
  };
  const [originDraft, setOriginDraft] = useState("");
  const [destDraft, setDestDraft] = useState("");
  const [cpmDraft, setCpmDraft] = useState(() => (filters.userCpmCostBrl != null ? String(filters.userCpmCostBrl) : ""));
  const [devPopoverOpen, setDevPopoverOpen] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(() => searchParams.get("telegram") === "1");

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
  const cabinStripRef = useRef<HTMLDivElement>(null);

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
    const qs = buildExploreSearchParams({ ...appliedFilters, cursor: null, limit: undefined }).toString();
    const nextUrl = qs ? `/explorar?${qs}` : "/explorar";
    window.history.replaceState(null, "", nextUrl);
    missRetryKeyRef.current = null;
    void loadExplore({ ...appliedFilters, cursor: null }, false, true);
    return () => {
      abortRef.current?.abort();
      if (missTimerRef.current) clearTimeout(missTimerRef.current);
    };
  }, [appliedFilters, loadExplore]);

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

  function setPointCost(value: number | null) {
    setCpmDraft(value != null ? String(value) : "");
    setFilters((prev) => ({ ...prev, userCpmCostBrl: value }));
  }

  function commitCpmDraft() {
    const normalized = cpmDraft.trim().replace(",", ".");
    if (!normalized) {
      setPointCost(null);
      return;
    }
    const parsed = Number(normalized);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 500) setPointCost(Math.round(parsed * 100) / 100);
  }

  function selectCabin(value: Cabin | "") {
    setFilters((prev) => ({ ...prev, cabin: value }));
  }

  function onCabinStripKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = CABIN_STRIP.findIndex((choice) => choice.value === filters.cabin);
    const last = CABIN_STRIP.length - 1;
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? last
        : event.key === "ArrowRight" ? (index >= last ? 0 : index + 1) : (index <= 0 ? last : index - 1);
    selectCabin(CABIN_STRIP[next].value);
    cabinStripRef.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  }

  function resetFilters() {
    setOriginDraft("");
    setDestDraft("");
    setCpmDraft("");
    setFilters((prev) => ({ ...DEFAULT_FILTERS, simulateError: prev.simulateError }));
  }

  function showReferenceTables() {
    document.getElementById(SWEET_SPOTS_ANCHOR)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const cache = response?.cache;
  const capabilities = response?.capabilities;
  const isValidationError = httpError?.code === "VALIDATION_ERROR";
  const isUnauthorizedError = httpError?.code === "UNAUTHORIZED";
  const isProviderError =
    (httpError !== null && !isValidationError && !isUnauthorizedError) ||
    cache?.providerStatus === "PROVIDER_ERROR";
  const liveWithoutMiles = capabilities?.mode === "live" && !capabilities.awardLive;
  const wantsMiles =
    appliedFilters.mode === "award" ||
    appliedFilters.programs.length > 0 ||
    appliedFilters.minSeats != null ||
    appliedFilters.maxMiles != null;
  const wantsPremiumCabin = appliedFilters.cabin !== "" && appliedFilters.cabin !== "economy";
  const missingLiveSource =
    liveWithoutMiles && (wantsMiles || (wantsPremiumCabin && !capabilities?.premiumCashLive));
  const emptyForMissingSource = missingLiveSource && !loading && items.length === 0;
  const pointCost = appliedFilters.userCpmCostBrl;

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
      ? [{ key: `cabin-${filters.cabin}`, label: CABIN_LABELS[filters.cabin], onRemove: () => selectCabin("") }]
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
    ...(filters.minSeats != null
      ? [
          {
            key: "min-seats",
            label: `${filters.minSeats}+ assento${filters.minSeats === 1 ? "" : "s"}`,
            onRemove: () => setFilters((prev) => ({ ...prev, minSeats: null })),
          },
        ]
      : []),
    ...(filters.maxMiles != null
      ? [
          {
            key: "max-miles",
            label: `Até ${formatMilesCap(filters.maxMiles)}`,
            onRemove: () => setFilters((prev) => ({ ...prev, maxMiles: null })),
          },
        ]
      : []),
    ...(filters.userCpmCostBrl != null
      ? [
          {
            key: "cpm",
            label: `Milheiro ${formatBrl(filters.userCpmCostBrl)}`,
            onRemove: () => setPointCost(null),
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
  const moreCount =
    (filters.mode !== "both" ? 1 : 0) +
    (filters.directOnly ? 1 : 0) +
    (filters.minSeats != null ? 1 : 0) +
    (filters.maxMiles != null ? 1 : 0);

  return (
    <section className="tv-explore-shell" aria-label="Radar de resgates em milhas e tarifas em dinheiro">
      {/* Cabeçalho compacto de 1 linha */}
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
            {capabilities?.awardLive ? (
              <>
                <span className="tv-meta-sep" aria-hidden="true">
                  ·
                </span>
                <span className="tv-live-miles" data-testid="award-live-chip">
                  Milhas ao vivo
                </span>
              </>
            ) : null}
          </span>
        </div>

        <div className="page-bar-right">
          <TelegramTrigger expanded={telegramOpen} onClick={() => setTelegramOpen(true)} />
          <button
            type="button"
            className="btn btn-secondary btn-sm tv-refresh-btn"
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

      {/* Faixa de cabines: Executiva / Primeira a 1 clique */}
      <div
        className="tv-cabin-strip"
        role="radiogroup"
        aria-label="Cabine"
        ref={cabinStripRef}
        onKeyDown={onCabinStripKey}
        data-testid="cabin-strip"
      >
        {CABIN_STRIP.map((choice) => {
          const selected = filters.cabin === choice.value;
          return (
            <button
              key={choice.value || "all"}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              className={`tv-cabin-pill${selected ? " is-active" : ""}${
                choice.value === "business" || choice.value === "first" ? " is-premium" : ""
              }`}
              onClick={() => selectCabin(choice.value)}
              data-testid={`cabin-pill-${choice.value || "all"}`}
            >
              {choice.label}
            </button>
          );
        })}
      </div>

      {/* Barra de filtros Miles-First (popovers no desktop, <dialog> Sheet no mobile) */}
      <div className="tv-filter-bar" role="toolbar" aria-label="Filtros de ofertas">
        {/* Origens */}
        <FilterPopover {...sheetEvents} label="Origens" onClear={() => setFilters(prev => ({ ...prev, origins: [] }))} activeCount={filters.origins.length} testId="popover-origins">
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
        <FilterPopover {...sheetEvents} label="Destinos" onClear={() => setFilters(prev => ({ ...prev, destinations: [] }))} activeCount={filters.destinations.length} testId="popover-destinations">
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
        <FilterPopover {...sheetEvents} label="Programas" onClear={() => setFilters(prev => ({ ...prev, programs: [] }))} activeCount={filters.programs.length} testId="popover-programs">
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

        {/* Seu milheiro */}
        <FilterPopover {...sheetEvents}
          label="Milheiro"
          onClear={() => setPointCost(null)}
          activeSummary={filters.userCpmCostBrl != null ? formatBrl(filters.userCpmCostBrl) : null}
          testId="popover-cpm"
        >
          {() => (
            <div className="tv-pop-body tv-pop-cpm">
              <span className="tv-pop-title">Seu milheiro (R$ por 1.000 milhas)</span>
              <div className="tv-pop-chips" role="radiogroup" aria-label="Custo do milheiro">
                <button
                  type="button"
                  role="radio"
                  aria-checked={filters.userCpmCostBrl == null}
                  className={`tv-pop-chip${filters.userCpmCostBrl == null ? " is-active" : ""}`}
                  onClick={() => setPointCost(null)}
                >
                  Ref. do programa
                </button>
                {CPM_PRESETS.map((preset) => {
                  const active = filters.userCpmCostBrl != null && Math.abs(filters.userCpmCostBrl - preset) < 0.001;
                  return (
                    <button
                      key={preset}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`tv-pop-chip mono${active ? " is-active" : ""}`}
                      onClick={() => setPointCost(preset)}
                    >
                      {formatBrl(preset)}
                    </button>
                  );
                })}
              </div>
              <label className="tv-pop-field" htmlFor="cpm-custom-input">
                <span>Outro valor (R$)</span>
                <input
                  id="cpm-custom-input"
                  className="input mono tv-pop-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="Ex.: 18,50"
                  value={cpmDraft}
                  onChange={(event) => setCpmDraft(event.target.value)}
                  onBlur={commitCpmDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitCpmDraft();
                    }
                  }}
                />
              </label>
              <p className="tv-pop-hint">Recalcula o custo equivalente em reais dos resgates na tabela e no detalhe.</p>
            </div>
          )}
        </FilterPopover>

        {/* Mais filtros */}
        <FilterPopover {...sheetEvents}
          label="Mais filtros"
          onClear={() => setFilters(prev => ({ ...prev, mode: "both", directOnly: false, minSeats: null, maxMiles: null }))}
          activeCount={moreCount}
          align="end"
          testId="popover-more"
        >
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
                <span className="tv-pop-title">Assentos mínimos no resgate</span>
                <div className="tv-pop-seg tv-pop-seg-4" role="radiogroup" aria-label="Assentos mínimos no resgate">
                  {SEAT_CHOICES.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      role="radio"
                      aria-checked={filters.minSeats === opt.value}
                      className={filters.minSeats === opt.value ? "is-active" : ""}
                      onClick={() => setFilters((prev) => ({ ...prev, minSeats: opt.value }))}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tv-pop-group">
                <span className="tv-pop-title">Teto de milhas</span>
                <div className="tv-pop-chips" role="radiogroup" aria-label="Teto de milhas">
                  {MILES_CAPS.map((cap) => {
                    const active = filters.maxMiles === cap;
                    return (
                      <button
                        key={cap ?? "none"}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`tv-pop-chip${active ? " is-active" : ""}`}
                        onClick={() => setFilters((prev) => ({ ...prev, maxMiles: cap }))}
                      >
                        {cap == null ? "Sem limite" : `até ${formatMilesCap(cap)}`}
                      </button>
                    );
                  })}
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
                <span>Só voo direto</span>
              </label>
            </div>
          )}
        </FilterPopover>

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

      {/* Status honesto das fontes ao vivo (só quando a Seats.aero não está conectada) */}
      {liveWithoutMiles && capabilities ? (
        <LiveSourcesBanner capabilities={capabilities} onShowReference={showReferenceTables} />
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

      {/* Tabela Miles-First (cards no mobile) */}
      <div className="tv-table-shell">
        <div className="table-wrap">
          <table className="table tv-explore-table" data-testid="explore-table">
            <thead>
              <tr>
                <th>Rota &amp; Voo</th>
                <th>Cabine &amp; Programa</th>
                <th>Resgate (milhas)</th>
                <th>Ref. dinheiro</th>
                <th className="tv-col-action">
                  <span className="visually-hidden">Ação</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="tv-empty-cell">
                    Carregando ofertas em cache…
                  </td>
                </tr>
              ) : emptyForMissingSource ? (
                <tr>
                  <td colSpan={5} className="tv-empty-cell tv-empty-explain" data-testid="missing-source-empty">
                    <strong>Sem resgates ao vivo para este filtro.</strong>
                    <span>
                      {wantsPremiumCabin
                        ? "Executiva e Primeira em milhas dependem da Seats.aero, que ainda não está conectada. "
                        : "Resgates em milhas dependem da Seats.aero, que ainda não está conectada. "}
                      Não inventamos disponibilidade: abaixo estão as tabelas oficiais de referência para essa busca.
                    </span>
                    <span className="tv-empty-actions">
                      <button type="button" className="btn btn-secondary btn-sm" onClick={showReferenceTables}>
                        Ver tabelas de referência
                      </button>
                      <button type="button" className="tv-link-btn" onClick={resetFilters}>
                        Limpar filtros
                      </button>
                    </span>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="tv-empty-cell">
                    Nenhuma oferta encontrada para os filtros atuais.{" "}
                    <button type="button" className="tv-link-btn" onClick={resetFilters}>
                      Limpar filtros
                    </button>
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <OfferRow
                    key={`${item.id}-${item.providerId}`}
                    item={item}
                    pointCost={pointCost}
                    onOpen={() => setSelectedItem(item)}
                  />
                ))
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

      {/* Tabelas oficiais de referência & sweet spots (nunca misturadas às ofertas ao vivo) */}
      <SweetSpotsPanel
        origins={appliedFilters.origins}
        destinations={appliedFilters.destinations}
        cabin={appliedFilters.cabin}
        programs={appliedFilters.programs}
        maxMiles={appliedFilters.maxMiles ?? null}
        userCpmCostBrl={pointCost}
        emphasis={emptyForMissingSource}
        onCreateAlert={() => setTelegramOpen(true)}
      />

      {/* Drawer Lateral com Histórico + Slider do milheiro + Alerta Telegram */}
      <ExploreDealDrawer
        item={selectedItem}
        initialPointCost={filters.userCpmCostBrl}
        onClose={() => setSelectedItem(null)}
      />

      {telegramOpen ? <TelegramConnectSheet onClose={() => setTelegramOpen(false)} /> : null}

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

function stopsLabel(stops: number | undefined): string {
  if (stops === 0) return "Direto";
  if (stops != null) return `${stops} parada${stops > 1 ? "s" : ""}`;
  return "Escalas n/d";
}

/** Linha da tabela (vira card no mobile): rota, cabine/programa, resgate em milhas, referência em dinheiro e ação. */
function OfferRow({ item, pointCost, onOpen }: { item: FareItem; pointCost: number | null; onOpen: () => void }) {
  const isAward = item.kind === "award";
  const equivalent = awardEquivalent(item, pointCost);
  const cashRef = isAward ? item.pricing.cashReferenceBrl : item.pricing.cashBrl;
  const taxes =
    item.pricing.taxesBrl != null
      ? formatBrl(item.pricing.taxesBrl, true)
      : item.pricing.taxesOriginal
        ? `${item.pricing.taxesOriginal.currency} ${compactInt.format(Math.round(item.pricing.taxesOriginal.amount))}`
        : null;
  const duration = formatDuration(item.durationMin);
  const carrier = item.flightNumbers[0] ?? (item.operatingCarriers.length ? item.operatingCarriers.join("/") : "Voo");
  const premium = item.cabin === "business" || item.cabin === "first";

  return (
    <tr className={`tv-offer-row${isAward ? " is-award" : " is-cash"}`} data-testid="explore-offer-row">
      <td className="tv-cell-route" data-label="Rota & Voo">
        <div className="tv-route-line">
          <span className="tv-route-code mono" translate="no">
            {item.origin} → {item.destination}
          </span>
          <span className="tv-route-date mono">{formatShortDate(item.departDate)}</span>
        </div>
        <div className="tv-cell-sub">
          <span className="mono" translate="no">
            {carrier}
          </span>
          <span aria-hidden="true">·</span>
          <span>{stopsLabel(item.stops)}</span>
          {duration !== "—" ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="mono">{duration}</span>
            </>
          ) : null}
        </div>
      </td>

      <td className="tv-cell-meta" data-label="Cabine & Programa">
        <div className="tv-cabin-line">
          <span className={`tv-cabin-badge is-${item.cabin}${premium ? " is-premium" : ""}`}>{CABIN_LABELS[item.cabin]}</span>
          <span className={`tv-program-tag${isAward ? " is-award" : ""}`}>
            {isAward ? item.programName ?? item.program ?? "Milhas" : "Dinheiro"}
          </span>
        </div>
        <div className="tv-cell-sub">
          {isAward ? (
            item.seatsAvailable != null ? (
              <span className="tv-seat-badge" data-testid="seat-badge">
                {item.seatsAvailable} assento{item.seatsAvailable === 1 ? "" : "s"}
              </span>
            ) : (
              <span>Assentos n/d</span>
            )
          ) : (
            <span>Tarifa em cache</span>
          )}
        </div>
      </td>

      <td className="tv-cell-award" data-label="Resgate (milhas)">
        {isAward && equivalent ? (
          <div className="tv-price-stack">
            <div className="tv-price-line mono">
              <strong className="tv-miles-main">{formatCompactMiles(item.pricing.miles)}</strong>
              {equivalent.taxesKnown && taxes ? (
                <span className="tv-taxes-sub">+ {taxes} taxas</span>
              ) : (
                <span className="tv-taxes-sub">+ taxas a confirmar</span>
              )}
            </div>
            <div className="tv-cell-sub mono tv-equiv" data-testid="award-equivalent">
              {equivalent.totalBrl != null ? (
                <>
                  ≈ {formatBrl(equivalent.totalBrl, true)} a {formatBrl(equivalent.cpmBrl)}/milheiro
                  {equivalent.basis === "benchmark" ? " (ref.)" : ""}
                </>
              ) : (
                <>Taxas a confirmar ({formatBrl(equivalent.cpmBrl)}/milheiro)</>
              )}
            </div>
          </div>
        ) : (
          <span className="tv-no-award">Sem emissão em milhas</span>
        )}
      </td>

      <td className="tv-cell-cash" data-label="Ref. dinheiro">
        {cashRef != null ? (
          <div className="tv-price-stack">
            <div className="tv-price-line mono">
              <strong className="tv-cash-main">{formatBrl(cashRef, true)}</strong>
            </div>
            {isAward && equivalent?.savingsBrl != null ? (
              equivalent.savingsBrl > 0 ? (
                <div className="tv-cell-sub tv-savings">Economiza {formatBrl(equivalent.savingsBrl, true)}</div>
              ) : (
                <div className="tv-cell-sub">Milhas custam {formatBrl(-equivalent.savingsBrl, true)} a mais</div>
              )
            ) : (
              <div className="tv-cell-sub">{isAward ? "Referência · comparação pendente" : "Tarifa paga · ref."}</div>
            )}
          </div>
        ) : (
          <span className="tv-no-award">Sem referência</span>
        )}
      </td>

      <td className="tv-col-action" data-label="Detalhes">
        <button
          type="button"
          className="btn btn-secondary btn-sm tv-inspect-btn"
          onClick={onOpen}
          data-testid="open-drawer-btn"
        >
          Ver detalhes
        </button>
      </td>
    </tr>
  );
}

const SOURCE_STEPS = [
  "Assine o plano Pro da Seats.aero e gere a chave da Partner API nas configurações da sua conta.",
  "No arquivo .env.local do servidor, preencha SEATS_AERO_API_KEY (opcional: SERPAPI_API_KEY ou SEARCHAPI_API_KEY para Executiva/Primeira em dinheiro).",
  "Reinicie o servidor e filtre por Executiva: os resgates aparecem com o selo Milhas ao vivo.",
];

/** Callout honesto e compacto sobre as fontes ao vivo ativas (sem chaves, URLs ou segredos). */
function LiveSourcesBanner({ capabilities, onShowReference }: {
  capabilities: ProviderCapabilities; onShowReference: () => void;
}) {
  const sources = [
    { key: "economy", on: capabilities.economyCashLive, label: "Econômica em dinheiro", detail: "Travelpayouts" },
    { key: "premium", on: capabilities.premiumCashLive, label: "Executiva/Primeira em dinheiro", detail: "SerpApi ou SearchApi" },
    { key: "award", on: capabilities.awardLive, label: "Milhas em todas as cabines", detail: "Seats.aero" },
  ];
  return (
    <aside className="tv-live-banner" aria-label="Fontes de dados ao vivo" data-testid="live-source-banner">
      <div className="tv-live-banner-main">
        <ul className="tv-source-pills">
          {sources.map((source) => (
            <li key={source.key} className={`tv-source-pill${source.on ? " is-on" : " is-off"}`}>
              <span className="tv-source-mark" aria-hidden="true">
                {source.on ? "✓" : "○"}
              </span>
              <span>
                {source.label} <span className="tv-source-detail">· {source.detail}</span>
              </span>
              <span className="visually-hidden">{source.on ? "ativa ao vivo" : "não conectada"}</span>
            </li>
          ))}
        </ul>
        <p className="tv-live-copy">
          Para ver <strong>milhas e Executiva/Primeira ao vivo</strong>, conecte a Seats.aero. Sem essa fonte não exibimos
          disponibilidade inventada: só{" "}
          <button type="button" className="tv-link-btn" onClick={onShowReference}>
            tabelas oficiais de referência
          </button>
          .
        </p>
      </div>
      {process.env.NODE_ENV !== "production" ? (
        <details className="tv-live-guide">
          <summary>Conectar em 3 passos</summary>
          <ol>
            {SOURCE_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="muted">Guia completo: docs/SEATS_AERO_SETUP.md</p>
        </details>
      ) : null}
    </aside>
  );
}
