"use client";

import { salesEnd } from "@/core/search/query";

import {
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import type { Cabin, ExploreResponse, FareItem } from "@/core/contracts";
import { buildExploreSearchParams, fetchExplore, type ExploreFilters } from "@/lib/exploreApi";
import { FilterPopover } from "./ui/FilterPopover";
import { Sheet } from "./ui/Sheet";
import { ExploreDealDrawer } from "./ExploreDealDrawer";
import type { ExplorePriceMap as ExplorePriceMapComponent } from "./ExplorePriceMap";
import {
  autoOriginRejected,
  cursorForFilters,
  defaultMonitorOrigin,
  exploreFiltersKey,
  filtersForUrl,
  nextPageFrom,
  originHint,
  readOriginDismissed,
  readRememberedOrigin,
  rememberOriginDismissed,
  type MetroOrigins,
  type NextPage,
  type RememberedOrigin,
} from "./exploreState";
import { exploreUrl } from "./exploreUrl";
import { SweetSpotsPanel } from "./SweetSpotsPanel";
import { TelegramConnectSheet, TelegramTrigger } from "./TelegramConnect";
import { readSavedMilheiro, saveUserMilheiro } from "./userMilheiro";
import {
  awardEquivalent, countExploreSheetFilters, groupOffersByDestination, type DestinationGroup,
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

function PriceMapLoading() {
  return (
    <div className="xp-map">
      <p className="xp-map-loading" role="status">
        Carregando mapa…
      </p>
    </div>
  );
}

/** O pedaço do mapa não baixou (rede instável ou aba aberta durante uma atualização do site). */
function PriceMapUnavailable() {
  return (
    <div className="xp-map">
      <div className="xp-map-loading xp-map-error" role="alert">
        <p>Não foi possível carregar o mapa. A lista de destinos continua funcionando.</p>
        <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
          Recarregar a página
        </button>
      </div>
    </div>
  );
}

// Mapa de preços (d3-geo + world-atlas) só baixa quando a visão Mapa aparece na tela
const loadPriceMap = () => import("./ExplorePriceMap");
const ExplorePriceMap = dynamic(
  () =>
    loadPriceMap()
      .then((m): ComponentType<ComponentProps<typeof ExplorePriceMapComponent>> => m.ExplorePriceMap)
      .catch(() => PriceMapUnavailable),
  { ssr: false, loading: PriceMapLoading },
);
const preloadPriceMap = () => {
  loadPriceMap().catch(() => {});
};
/** Complemento exato do `@media (max-width:1023px)` do CSS (sem buraco em larguras fracionadas com zoom). */
const WIDE_VIEWPORT_QUERY = "not all and (max-width: 1023px)";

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
  showListOnlyWhenTyping = false,
}: {
  id: string;
  title: string;
  placeholder: string;
  quickCodes: readonly string[];
  selected: string[];
  onToggle: (code: string) => void;
  onAddCustom: (raw: string) => void;
  chipTestPrefix: string;
  showListOnlyWhenTyping?: boolean;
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
  const quickSet = new Set(quickCodes);
  const list =
    qNorm.length >= 2 && remote.length > 0
      ? remote
      : qNorm.length > 0
        ? DEFAULT_EXPLORE_AIRPORTS.filter(
            (a) => a.code.toLowerCase().includes(qNorm) || a.name.toLowerCase().includes(qNorm),
          )
        : DEFAULT_EXPLORE_AIRPORTS.filter((a) => !quickSet.has(a.code));
  const showList = !showListOnlyWhenTyping || qNorm.length > 0;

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
      {showList ? (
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
      ) : null}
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
  limit: 100,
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

  const nowLocal = new Date();
  const localToday = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, "0")}-${String(nowLocal.getDate()).padStart(2, "0")}`;
  const rawDepartFrom = params.get("departFrom") || undefined;
  const rawDepartTo = params.get("departTo") || undefined;
  const departTo = rawDepartTo && rawDepartTo >= localToday ? rawDepartTo : undefined;
  const departFrom = rawDepartFrom
    ? rawDepartFrom < localToday
      ? (departTo ? localToday : undefined)
      : rawDepartFrom
    : undefined;

  return {
    ...DEFAULT_FILTERS,
    departFrom,
    departTo: departFrom && departTo && departTo < departFrom ? undefined : departTo,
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

export function ExploreMonitorClient({ metroOrigins }: { metroOrigins: MetroOrigins }) {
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
  const [view, setView] = useState<"map" | "list">("map");
  const [mobileMap, setMobileMap] = useState(false);
  // depois de aberto no celular, o mapa fica montado (só escondido) para não perder zoom e posição
  const [mobileMapOpened, setMobileMapOpened] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  // null até o efeito medir a tela: o mapa de preços não baixa no celular sem o cliente pedir
  const [wideViewport, setWideViewport] = useState<boolean | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [telegramOpen, setTelegramOpen] = useState(() => searchParams.get("telegram") === "1");
  // Origem padrão: com "origins" na URL ela manda; sem isso, a última origem buscada (lida em efeito)
  const [originReady, setOriginReady] = useState(() => searchParams.get("origins") !== null);
  const [autoOrigin, setAutoOrigin] = useState<RememberedOrigin | null>(null);
  const autoOriginCode = autoOrigin?.airport ?? null;

  const [response, setResponse] = useState<ExploreResponse | null>(null);
  const [items, setItems] = useState<FareItem[]>([]);
  const [nextPage, setNextPage] = useState<NextPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [httpError, setHttpError] = useState<{ code: string; message: string; status: number } | null>(null);
  const [selectedItem, setSelectedItem] = useState<FareItem | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const missRetryKeyRef = useRef<string | null>(null);
  const missTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const groups = useMemo(() => groupOffersByDestination(items), [items]);
  const cabinStripRef = useRef<HTMLDivElement>(null);

  const displayedKey = useRef("");
  const loadExplore = useCallback(async (nextFilters: ExploreFilters, append = false, allowMissRetry = true) => {
    abortRef.current?.abort();
    if (missTimerRef.current) {
      clearTimeout(missTimerRef.current);
      missTimerRef.current = null;
    }
    const controller = new AbortController();
    abortRef.current = controller;

    if (append) setLoadingMore(true);
    else {
      setLoading(true);
      // filtros novos: o cursor da consulta anterior não vale mais
      setNextPage(null);
    }
    setHttpError(null);

    const filterKey = exploreFiltersKey(nextFilters);
    if (displayedKey.current !== filterKey) {
      setItems([]);
      setResponse(null);
      displayedKey.current = filterKey;
    }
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
      setNextPage(nextPageFrom(outcome.data.pagination, filterKey));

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

  // Origem lembrada (localStorage) só em efeito: o HTML do servidor e a 1ª pintura não dependem dela.
  // A 1ª consulta espera esta decisão para não buscar todas as origens e logo depois só uma.
  useEffect(() => {
    if (originReady) return;
    const origin = defaultMonitorOrigin({
      urlOrigins: searchParams.get("origins"),
      remembered: readRememberedOrigin(),
      metros: metroOrigins,
      dismissed: readOriginDismissed(),
    });
    if (origin) {
      setFilters((prev) => (prev.origins.length ? prev : { ...prev, origins: [origin.airport] }));
      setAutoOrigin(origin);
    }
    setOriginReady(true);
    // só na abertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let query: MediaQueryList;
    try {
      query = window.matchMedia(WIDE_VIEWPORT_QUERY);
    } catch {
      setWideViewport(true);
      return;
    }
    const sync = () => setWideViewport(query.matches);
    sync();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", sync);
      return () => query.removeEventListener("change", sync);
    }
    // Safari < 14
    query.addListener(sync);
    return () => query.removeListener(sync);
  }, []);

  // URL reflete filtros e painel do Telegram sem apagar o que é de outras seções (?de=, #mapa).
  // A origem aplicada sozinha pelo navegador não entra no link compartilhável.
  useEffect(() => {
    if (!originReady) return;
    const filtersQs = buildExploreSearchParams({ ...filtersForUrl(appliedFilters, autoOriginCode), cursor: null, limit: undefined });
    window.history.replaceState(null, "", exploreUrl({ search: window.location.search, hash: window.location.hash, filters: filtersQs, telegramOpen }));
  }, [appliedFilters, autoOriginCode, originReady, telegramOpen]);

  // Código lembrado que a consulta não aceita: sai a origem automática e voltam todas as origens
  const rejectAutoOrigin = autoOriginRejected({ errorCode: httpError?.code ?? null, origins: appliedFilters.origins, autoOrigin: autoOriginCode });
  useEffect(() => {
    if (!rejectAutoOrigin || autoOriginCode === null) return;
    setAutoOrigin(null);
    setFilters((prev) => ({ ...prev, origins: prev.origins.filter((code) => code !== autoOriginCode) }));
  }, [rejectAutoOrigin, autoOriginCode]);

  useEffect(() => {
    if (!originReady) return;
    missRetryKeyRef.current = null;
    void loadExplore({ ...appliedFilters, cursor: null }, false, true);
    return () => {
      abortRef.current?.abort();
      if (missTimerRef.current) clearTimeout(missTimerRef.current);
    };
  }, [appliedFilters, loadExplore, originReady]);

  // Qualquer mexida do cliente nas origens vira escolha dele: entra no link e a origem automática
  // não volta nesta sessão (nem depois de "Limpar" ou de tirar o chip e recarregar).
  function markOriginsManual() {
    if (autoOrigin === null) return;
    setAutoOrigin(null);
    rememberOriginDismissed();
  }

  function clearOrigins() {
    markOriginsManual();
    setFilters((prev) => ({ ...prev, origins: [] }));
  }

  function toggleOrigin(code: string) {
    markOriginsManual();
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
    markOriginsManual();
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

  useEffect(() => {
    // Carrega o custo do milheiro salvo pelo viajante (Simulador/Gaveta) quando a URL não especificou outro.
    if (searchParams.get("userCpmCostBrl") !== null) return;
    const saved = readSavedMilheiro();
    if (saved != null) {
      setCpmDraft(String(saved));
      setFilters((prev) => (prev.userCpmCostBrl == null ? { ...prev, userCpmCostBrl: saved } : prev));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setPointCost(value: number | null) {
    setCpmDraft(value != null ? String(value) : "");
    setFilters((prev) => ({ ...prev, userCpmCostBrl: value }));
    saveUserMilheiro(value);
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
    markOriginsManual();
    setOriginDraft("");
    setDestDraft("");
    setCpmDraft("");
    setFilters((prev) => ({ ...DEFAULT_FILTERS, simulateError: prev.simulateError }));
  }

  const cache = response?.cache;

  const isValidationError = httpError?.code === "VALIDATION_ERROR";
  const isUnauthorizedError = httpError?.code === "UNAUTHORIZED";
  const isProviderError =
    (httpError !== null && !isValidationError && !isUnauthorizedError) ||
    cache?.providerStatus === "PROVIDER_ERROR";
  const empty = !loading && !httpError && !isProviderError && groups.length === 0;
  const pointCost = appliedFilters.userCpmCostBrl;
  // Só oferece a página seguinte quando a resposta trouxe cursor para os filtros que estão valendo
  const loadMoreCursor = cursorForFilters(nextPage, exploreFiltersKey(appliedFilters));
  const showOriginHint = autoOrigin !== null && filters.origins.length === 1 && filters.origins[0] === autoOrigin.airport;
  const showPriceMap = view === "map" && (wideViewport === true || mobileMapOpened);
  const hasCachedFallback =
    isProviderError && !httpError && !isValidationError && !isUnauthorizedError && groups.length > 0;
  const showErrorBanner = (httpError !== null || (isProviderError && !hasCachedFallback)) && !rejectAutoOrigin;

  // Chips ativos exibidos SOMENTE quando algum filtro está selecionado
  const activeChips: { key: string; label: string; onRemove: () => void }[] = [
    ...(["departFrom", "departTo"] as const).flatMap(key => {
      const date = filters[key];
      return date ? [{ key, label: (key === "departFrom" ? "A partir de " : "Até ") + date.split("-").reverse().join("/"),
        onRemove: () => setFilters(prev => ({ ...prev, [key]: undefined })) }] : [];
    }),
    ...filters.origins.map((code) => ({
      key: `orig-${code}`,
      label: `Saindo de ${code}`,
      onRemove: () => toggleOrigin(code),
    })),
    ...filters.destinations.map((code) => ({
      key: `dest-${code}`,
      label: `Indo para ${code}`,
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
    process.env.NODE_ENV !== "production" && cache?.isSynthetic === true;
  const periodCount = filters.departFrom || filters.departTo ? 1 : 0;
  const periodFields = (
    <fieldset className="xp-period">
      <legend>Período de partida</legend>
      <label>De
        <input className="input" type="date" min={new Date().toISOString().slice(0, 10)} max={filters.departTo || salesEnd()}
          value={filters.departFrom ?? ""} onChange={e => { const value = e.currentTarget.value;
            setFilters(prev => ({ ...prev, departFrom: value || undefined })); }} />
      </label>
      <label>Até
        <input className="input" type="date" min={filters.departFrom || new Date().toISOString().slice(0, 10)} max={salesEnd()}
          value={filters.departTo ?? ""} onChange={e => { const value = e.currentTarget.value;
            setFilters(prev => ({ ...prev, departTo: value || undefined })); }} />
      </label>
    </fieldset>
  );
  const moreCount = periodCount +
    (filters.mode !== "both" ? 1 : 0) +
    (filters.directOnly ? 1 : 0) +
    (filters.minSeats != null ? 1 : 0) +
    (filters.maxMiles != null ? 1 : 0);
  const mobileFilterCount = countExploreSheetFilters(filters) + periodCount;
  const mobileOriginSummary =
    filters.origins.length === 1
      ? filters.origins[0]
      : filters.origins.length > 1
        ? `${filters.origins[0]} +${filters.origins.length - 1}`
        : null;

  return (
    <section className="tv-explore-shell" aria-label="Radar de resgates em milhas e tarifas em dinheiro">
      {/* Cabeçalho compacto de 1 linha */}
      <div className="page-bar">
        <div className="page-bar-left">
          <h1>Explorar destinos</h1>
          <span className="tv-meta-inline" aria-live="polite">
            <span
              className={`tv-dot ${
                hasCachedFallback
                  ? "is-warn"
                  : isProviderError
                    ? "is-danger"
                    : isValidationError || isUnauthorizedError
                      ? "is-warn"
                      : cache?.status === "fresh"
                        ? "is-ok"
                        : "is-muted"
              }`}
              aria-hidden="true"
            />
            {loading
              ? "Consultando destinos…"
              : hasCachedFallback
                ? `Preços salvos em cache · ${groups.length} ${groups.length === 1 ? "destino" : "destinos"}`
                : isProviderError
                  ? "Atualização indisponível"
                  : [
                      cache?.isSynthetic
                        ? "Demonstração"
                        : cache?.cacheAgeSec != null
                          ? "Atualizado " + formatCacheAge(cache.cacheAgeSec)
                          : null,
                      groups.length + (groups.length === 1 ? " destino encontrado" : " destinos encontrados"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
          </span>
        </div>

        <div className="page-bar-right">
          <div className="xp-segment" aria-label="Visualização">
            <button aria-pressed={view === "map"} onClick={() => setView("map")}>Mapa</button>
            <button aria-pressed={view === "list"} onClick={() => setView("list")}>Lista</button>
          </div>
          <TelegramTrigger expanded={telegramOpen} onClick={() => setTelegramOpen(true)} />
          <button
            type="button"
            className={`btn btn-secondary btn-sm tv-refresh-btn${loading ? " is-loading" : ""}`}
            onClick={() => void loadExplore({ ...appliedFilters, cursor: null }, false, false)}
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
            <span className="tv-refresh-label">Atualizar</span>
          </button>
        </div>
      </div>

      {/* Toolbar Precision Dark: faixa de cabines + filtros agrupados (desktop) / chips deslizáveis (mobile) */}
      <div className="tv-toolbar">
      {/* Faixa de cabines: Executiva / Primeira a 1 clique (no mobile ganha o chip "Só diretos" ao lado) */}
      <div className="tv-quick-row">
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
        <button
          type="button"
          className={`tv-cabin-pill tv-direct-chip${filters.directOnly ? " is-active" : ""}`}
          aria-pressed={filters.directOnly}
          onClick={() => setFilters((prev) => ({ ...prev, directOnly: !prev.directOnly }))}
          data-testid="quick-direct-chip"
        >
          Só diretos
        </button>
      </div>

      {/* Barra de filtros Miles-First (popovers no desktop, <dialog> Sheet no mobile) */}
      <div className="tv-filter-bar" role="toolbar" aria-label="Filtros de ofertas">
        {/* Origens */}
        <FilterPopover {...sheetEvents} label="Saindo de" onClear={clearOrigins} activeCount={filters.origins.length} testId="popover-origins">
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
        <FilterPopover {...sheetEvents} label="Indo para" onClear={() => setFilters(prev => ({ ...prev, destinations: [] }))} activeCount={filters.destinations.length} testId="popover-destinations">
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
          onClear={() => setFilters(prev => ({ ...prev, mode: "both", directOnly: false, minSeats: null, maxMiles: null, departFrom: undefined, departTo: undefined }))}
          activeCount={moreCount}
          align="end"
          testId="popover-more"
        >
          {() => (
            <div className="tv-pop-body tv-pop-more">
              <div className="tv-pop-group">
                {periodFields}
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
      </div>

      {/* Barra compacta no mobile: Origem, Filtros com contador e Ver mapa logo acima dos resultados */}
      <div className="xp-mobile-bar" role="toolbar" aria-label="Controles rápidos">
        <FilterPopover
          {...sheetEvents}
          label="Origem"
          activeSummary={mobileOriginSummary}
          onClear={clearOrigins}
          testId="mobile-popover-origins"
        >
          {() => (
            <AirportMultiDropdown
              id="mobile-origin-iata-input"
              title="Aeroportos de Origem"
              placeholder="Buscar cidade ou código (ex.: GRU, Vitória)"
              quickCodes={QUICK_ORIGINS}
              selected={filters.origins}
              onToggle={toggleOrigin}
              onAddCustom={addCustomOrigins}
              chipTestPrefix="mobile-origin-chip"
            />
          )}
        </FilterPopover>

        <button
          type="button"
          className={`btn btn-secondary xp-mobile-filter-btn${mobileFilterCount > 0 ? " is-active" : ""}`}
          onClick={() => setMobileFiltersOpen(true)}
          aria-expanded={mobileFiltersOpen}
          data-testid="mobile-filters-trigger"
        >
          <span>Filtros</span>
          {mobileFilterCount > 0 ? <span className="xp-filter-count mono">{mobileFilterCount}</span> : null}
        </button>

        {groups.length > 0 ? (
          <button
            type="button"
            className="btn btn-secondary xp-mobile-map-btn"
            onPointerEnter={preloadPriceMap}
            onFocus={preloadPriceMap}
            onClick={() => {
              setView("map");
              setMobileMap(view !== "map" || !mobileMap);
              setMobileMapOpened(true);
            }}
          >
            {view === "map" && mobileMap ? "Ver lista" : `Ver mapa (${groups.length})`}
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
          {showOriginHint && autoOrigin ? <span className="tv-origin-hint">{originHint(autoOrigin)}</span> : null}
        </div>
      ) : null}

      {showErrorBanner ? <div className="tv-error-banner" role="alert">
        <strong>{isValidationError ? httpError?.message : isUnauthorizedError ? "Entre para continuar" : "Não foi possível atualizar as tarifas agora."}</strong>
        <button className="btn btn-secondary" onClick={isValidationError ? resetFilters : () => void loadExplore(appliedFilters)}>Tentar novamente</button>
      </div> : null}
      {empty && <div className="xp-empty">
        <h2>{appliedFilters.departFrom || appliedFilters.departTo
          ? "Nenhuma tarifa encontrada no período selecionado"
          : "Nenhuma tarifa encontrada com esses filtros"}</h2>
        <p>Receba um aviso quando surgir uma oferta ou consulte as faixas de referência abaixo para planejar seus pontos.</p>
        <button className="btn btn-primary" onClick={() => setTelegramOpen(true)}>Avisar no Telegram</button>
        <button className="btn btn-secondary" onClick={appliedFilters.cabin ? () => selectCabin("") : resetFilters}>{appliedFilters.cabin ? "Ver todas as cabines" : "Limpar filtros"}</button>
      </div>}
      {loading && !groups.length && <p role="status">Buscando destinos…</p>}
      {!!groups.length && view === "map" && <>
        <div className={`xp-split ${mobileMap ? "xp-mobile-map" : ""}`}>
          <div className="xp-destinations">{groups.map((g) => <DestinationCard key={g.destination} group={g} pointCost={pointCost}
            active={g.destination === active} onHighlight={() => setActive(g.destination)} onOpen={setSelectedItem}
            onPlanPremium={spot => {
              setFilters(prev => ({
                ...prev,
                cabin: spot.cabin,
                destinations: [g.destination],
              }));
            }}/>)}</div>
          {showPriceMap ? <ExplorePriceMap groups={groups} active={active} onOpen={g => setSelectedItem(g.bestItem)} onSelect={code => {
            setActive(code);
            const card = document.getElementById("dest-" + code);
            if (card?.offsetParent) card.parentElement?.scrollTo({ top: card.offsetTop });
          }}/> : <PriceMapLoading />}
        </div>
      </>}
      <div className="tv-table-shell" hidden={!groups.length}>
        {view === "list" &&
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
              {                items.map((item) => (
                  <OfferRow
                    key={`${item.id}-${item.providerId}`}
                    item={item}
                    pointCost={pointCost}
                    onOpen={() => setSelectedItem(item)}
                  />
                ))
              }
            </tbody>
          </table>
        </div>}

        {loadMoreCursor ? (
          <div className="tv-load-more">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loadingMore}
              onClick={() => void loadExplore({ ...appliedFilters, cursor: loadMoreCursor }, true, false)}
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
        emphasis={empty}
        onCreateAlert={() => setTelegramOpen(true)}
      />

      {/* Drawer Lateral com Histórico + Slider do milheiro + Alerta Telegram */}
      <ExploreDealDrawer
        item={selectedItem}
        initialPointCost={filters.userCpmCostBrl}
        onClose={() => setSelectedItem(null)}
      />

      {mobileFiltersOpen ? (
        <Sheet id="mobile-explore-filters" label="Filtros" onClose={() => setMobileFiltersOpen(false)}>
          <div className="tv-mobile-sheet-filters">
            <div className="tv-pop-group">
              <span className="tv-pop-title">Cabine</span>
              <div className="tv-mobile-cabin-grid" role="radiogroup" aria-label="Cabine">
                {CABIN_STRIP.map((choice) => {
                  const selected = filters.cabin === choice.value;
                  return (
                    <button
                      key={choice.value || "all"}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={`tv-pop-chip${selected ? " is-active" : ""}`}
                      onClick={() => selectCabin(choice.value)}
                    >
                      {choice.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="tv-pop-group">
              {periodFields}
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
              <AirportMultiDropdown
                id="mobile-dest-iata-input"
                title="Destinos"
                placeholder="Buscar cidade ou código (ex.: LIS, Paris)"
                quickCodes={QUICK_DESTINATIONS}
                selected={filters.destinations}
                onToggle={toggleDestination}
                onAddCustom={addCustomDestinations}
                chipTestPrefix="mobile-dest-chip"
                showListOnlyWhenTyping
              />
            </div>

            <div className="tv-pop-group">
              <span className="tv-pop-title">Programas de fidelidade</span>
              <div className="tv-pop-chips" role="group" aria-label="Programas">
                {PROGRAM_OPTIONS.map((program) => {
                  const activeProg = filters.programs.includes(program.id);
                  return (
                    <button
                      key={program.id}
                      type="button"
                      aria-pressed={activeProg}
                      className={`tv-pop-chip${activeProg ? " is-active" : ""}`}
                      onClick={() => toggleProgram(program.id)}
                    >
                      {program.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="tv-pop-group">
              <span className="tv-pop-title">Seu milheiro (R$/1.000 mi)</span>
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
                  const activePreset = filters.userCpmCostBrl != null && Math.abs(filters.userCpmCostBrl - preset) < 0.001;
                  return (
                    <button
                      key={preset}
                      type="button"
                      role="radio"
                      aria-checked={activePreset}
                      className={`tv-pop-chip mono${activePreset ? " is-active" : ""}`}
                      onClick={() => setPointCost(preset)}
                    >
                      {formatBrl(preset)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="tv-pop-group">
              <span className="tv-pop-title">Teto de milhas</span>
              <div className="tv-pop-chips" role="radiogroup" aria-label="Teto de milhas">
                {MILES_CAPS.map((cap) => {
                  const activeCap = filters.maxMiles === cap;
                  return (
                    <button
                      key={cap ?? "none"}
                      type="button"
                      role="radio"
                      aria-checked={activeCap}
                      className={`tv-pop-chip${activeCap ? " is-active" : ""}`}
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
                onChange={(event) => setFilters((prev) => ({ ...prev, directOnly: event.target.checked }))}
              />
              <span>Só voo direto</span>
            </label>

            <div className="tv-mobile-sheet-actions">
              {activeChips.length > 0 ? (
                <button type="button" className="btn btn-ghost" onClick={resetFilters}>
                  Limpar filtros
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={() => setMobileFiltersOpen(false)}>
                Ver {groups.length} {groups.length === 1 ? "destino" : "destinos"}
              </button>
            </div>
          </div>
        </Sheet>
      ) : null}

      {telegramOpen ? <TelegramConnectSheet onClose={() => setTelegramOpen(false)} /> : null}

      {showDevCorner && <small className="tv-dev-corner">Dev · Mock</small>}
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
            <span>Tarifa em dinheiro</span>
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


function DestinationCard({ group: g, pointCost, active, onHighlight, onOpen, onPlanPremium }: {
  group: DestinationGroup;
  pointCost: number | null;
  /** Só o 1º card da lista recebe o Border Beam (ponto focal único do Precision Dark). */
  active: boolean;
  onHighlight: () => void;
  onOpen: (item: FareItem) => void;
  onPlanPremium: (spot: NonNullable<DestinationGroup["premiumSweetSpot"]>) => void;
}) {
  const item = g.bestItem;
  const ref = g.referenceSweetSpot;
  const premiumRef = g.premiumSweetSpot;
  const [showAllAwards, setShowAllAwards] = useState(false);
  const extraAwards = g.byProgram.length - 1;
  // A cabine já aparece no selo do topo: o itinerário traz só paradas, data, duração e voo/cia
  const itineraryDuration = formatDuration(item.durationMin);
  const itinerary = [
    stopsLabel(item.stops),
    formatShortDate(item.departDate),
    itineraryDuration !== "—" ? itineraryDuration : null,
    item.flightNumbers[0] ?? null,
  ].filter(Boolean).join(" · ");
  // Quando a tarifa em dinheiro é o próprio item do itinerário, voo e duração não se repetem no bloco de preço
  const cashIsItinerary = g.bestCash === item;

  return <article id={"dest-" + g.destination} className="xp-card" data-active={active} onMouseEnter={onHighlight} onFocus={onHighlight}>
    <div className="m-bp-top m-xp-bp-top">
      <span className="m-bp-route mono" translate="no">
        <strong>{g.origin}</strong>
        <span className="m-bp-line" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" />
          </svg>
        </span>
        <strong>{g.destination}</strong>
      </span>
      <span className="m-bp-trip">{CABIN_LABELS[item.cabin]}</span>
    </div>
    <header><div><small>{g.country}</small><h2>{g.city}</h2></div><span className="xp-route">{g.origin} → {g.destination}</span></header>
    <p className="xp-itinerary">{itinerary}</p>
    {g.byProgram.map((award, index) => {
      const equivalent = awardEquivalent(award, pointCost);
      const confirmed = !award.isSynthetic && award.availability === "confirmed";
      const availabilityLabel = confirmed
        ? "Resgate disponível"
        : award.isSynthetic || award.availability === "mock"
          ? "Resgate simulado"
          : award.availability === "historical"
            ? "Registro histórico"
            : "Resgate a confirmar";
      return <button className={`xp-award${index > 0 && !showAllAwards ? " xp-award-collapsed" : ""}`} key={award.id} onClick={() => onOpen(award)}>
        <span>{award.programName ?? award.program} · {award.origin} · {CABIN_LABELS[award.cabin]} · {formatShortDate(award.departDate)}</span>
        <div className="xp-award-headline">
          <strong>{formatCompactMiles(award.pricing.miles)} {equivalent?.taxesKnown ? "+ " + formatBrl(award.pricing.taxesBrl,true) : "+ taxas a confirmar"}</strong>
          <span className="xp-award-status">{availabilityLabel}</span>
        </div>
        {equivalent?.totalBrl != null && <span className="xp-award-calculation">≈ {formatBrl(equivalent.totalBrl,true)}</span>}
        {award.pricing.cashReferenceBrl != null && <span className="xp-award-cash-reference">Em dinheiro {formatBrl(award.pricing.cashReferenceBrl,true)}</span>}
        {equivalent?.savingsBrl != null && equivalent.savingsBrl > 0 && <span className="xp-award-calculation xp-award-savings">Economiza {formatBrl(equivalent.savingsBrl,true)}</span>}
      </button>;
    })}
    {g.bestCash && <div className="xp-fare"><small>Em dinheiro</small><strong>{formatBrl(g.bestCash.pricing.cashBrl,true)}</strong>
      {!cashIsItinerary || g.bestAward ? <span>{[g.bestCash.flightNumbers[0],formatDuration(g.bestCash.durationMin),...(g.bestAward ? [g.bestCash.origin,CABIN_LABELS[g.bestCash.cabin],formatShortDate(g.bestCash.departDate)] : [])].filter(t => t && t !== "—").join(" · ")}</span> : null}</div>}
    {/* Compara mesma cabine por padrão; referência de Executiva/Primeira aparece como ação própria */}
    {ref && !g.bestAward && (
      <div className="xp-ref">
        <div className="xp-ref-top">
          <strong className="mono">{ref.typicalMilesFrom.toLocaleString("pt-BR")}–{ref.typicalMilesTo.toLocaleString("pt-BR")} mi</strong>
          <span className="xp-ref-kind">Faixa estimada · sem assento garantido</span>
        </div>
        <span className="xp-ref-meta">{ref.programName} · {CABIN_LABELS[ref.cabin]}</span>
      </div>
    )}
    {premiumRef && !g.bestAward && (
      <button type="button" className="xp-ref-upgrade" onClick={() => onPlanPremium(premiumRef)}>
        <span>Planejar {CABIN_LABELS[premiumRef.cabin]} com {premiumRef.programName} · {premiumRef.typicalMilesFrom.toLocaleString("pt-BR")}–{premiumRef.typicalMilesTo.toLocaleString("pt-BR")} mi (faixa estimada)</span>
        <span aria-hidden="true">→</span>
      </button>
    )}
    <footer><span>{g.datesCount} {g.datesCount === 1 ? "data disponível" : "datas disponíveis"}</span>
      {extraAwards > 0 && (
        <button type="button" className="xp-more-awards" aria-expanded={showAllAwards} onClick={() => setShowAllAwards(!showAllAwards)}>
          {showAllAwards ? "Recolher opções" : `+${extraAwards} em milhas`}
        </button>
      )}
      <button type="button" onClick={() => onOpen(item)}>
        <span className="xp-desktop-label">Ver detalhes e comparar →</span>
        <span className="xp-mobile-label">Ver detalhes →</span>
      </button></footer>
  </article>;
}
