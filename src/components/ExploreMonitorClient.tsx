"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { Cabin, ExploreResponse, FareItem, Verdict } from "@/core/contracts";
import { buildExploreSearchParams, fetchExplore, type ExploreFilters } from "@/lib/exploreApi";
import { ExploreDealDrawer } from "./ExploreDealDrawer";
import {
  CABIN_LABELS,
  formatBrl,
  formatCacheAge,
  formatDuration,
  formatMiles,
  formatShortDate,
  MAX_MULTI_IATA,
  parseIataInput,
  PROGRAM_OPTIONS,
  QUICK_DESTINATIONS,
  QUICK_ORIGINS,
  scoreTone,
  verdictTone,
} from "./exploreHelpers";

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

const SCORE_SELECT_PRESETS = [50, 75, 85] as const;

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

  const [response, setResponse] = useState<ExploreResponse | null>(null);
  const [items, setItems] = useState<FareItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [httpError, setHttpError] = useState<{ code: string; message: string; status: number } | null>(null);
  const [selectedItem, setSelectedItem] = useState<FareItem | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const missRetryKeyRef = useRef<string | null>(null);
  const missTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

      // Se houve miss com refreshQueued, tenta uma reconsulta curta automaticamente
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

  function addCustomOrigins() {
    const parsed = parseIataInput(originDraft);
    if (!parsed.length) return;
    setFilters((prev) => ({
      ...prev,
      origins: [...new Set([...prev.origins, ...parsed])].slice(0, MAX_MULTI_IATA),
    }));
    setOriginDraft("");
  }

  function addCustomDestinations() {
    const parsed = parseIataInput(destDraft);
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
    setFilters(DEFAULT_FILTERS);
  }

  const cache = response?.cache;
  const isValidationError = httpError?.code === "VALIDATION_ERROR";
  const isUnauthorizedError = httpError?.code === "UNAUTHORIZED";
  const isProviderError =
    (httpError !== null && !isValidationError && !isUnauthorizedError) ||
    cache?.providerStatus === "PROVIDER_ERROR";
  const isScore75Active = (filters.minDealScore ?? 0) >= 75;
  const hasCustomScoreOption =
    filters.minDealScore !== null &&
    !(SCORE_SELECT_PRESETS as readonly number[]).includes(filters.minDealScore);

  return (
    <section className="tv-explore-shell" aria-label="Monitor de ofertas em milhas e dinheiro">
      {/* Barra de Filtros Multi-IATA & Deal Score */}
      <div className="panel tv-filter-panel">
        <div className="tv-filter-top">
          {/* Origens Multi-IATA */}
          <div className="tv-filter-group">
            <span className="tv-filter-label">Origens (multi-IATA)</span>
            <div className="tv-chip-row" role="group" aria-label="Origens rápidas">
              {QUICK_ORIGINS.map((code) => {
                const active = filters.origins.includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    className={`tv-iata-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => toggleOrigin(code)}
                    data-testid={`origin-chip-${code}`}
                    translate="no"
                  >
                    {code}
                  </button>
                );
              })}
              {filters.origins
                .filter((code) => !(QUICK_ORIGINS as readonly string[]).includes(code))
                .map((code) => (
                  <button
                    key={code}
                    type="button"
                    className="tv-iata-chip is-active"
                    aria-label={`Remover origem ${code}`}
                    onClick={() => toggleOrigin(code)}
                    translate="no"
                  >
                    {code} ×
                  </button>
                ))}
              <div className="tv-iata-inline">
                <label htmlFor="origin-iata-input" className="visually-hidden">
                  Adicionar aeroporto de origem (IATA)
                </label>
                <input
                  id="origin-iata-input"
                  name="originIata"
                  type="text"
                  value={originDraft}
                  onChange={(event) => setOriginDraft(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addCustomOrigins();
                    }
                  }}
                  placeholder="Ex.: CNF, BSB…"
                  maxLength={24}
                  spellCheck={false}
                  autoComplete="off"
                  className="tv-mini-input"
                />
                <button type="button" className="btn btn-ghost tv-mini-btn" onClick={addCustomOrigins}>
                  + Origem
                </button>
              </div>
            </div>
          </div>

          {/* Destinos Multi-IATA */}
          <div className="tv-filter-group">
            <span className="tv-filter-label">Destinos (multi-IATA)</span>
            <div className="tv-chip-row" role="group" aria-label="Destinos rápidos">
              {QUICK_DESTINATIONS.map((code) => {
                const active = filters.destinations.includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    className={`tv-iata-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => toggleDestination(code)}
                    data-testid={`dest-chip-${code}`}
                    translate="no"
                  >
                    {code}
                  </button>
                );
              })}
              {filters.destinations
                .filter((code) => !(QUICK_DESTINATIONS as readonly string[]).includes(code))
                .map((code) => (
                  <button
                    key={code}
                    type="button"
                    className="tv-iata-chip is-active"
                    aria-label={`Remover destino ${code}`}
                    onClick={() => toggleDestination(code)}
                    translate="no"
                  >
                    {code} ×
                  </button>
                ))}
              <div className="tv-iata-inline">
                <label htmlFor="dest-iata-input" className="visually-hidden">
                  Adicionar aeroporto de destino (IATA)
                </label>
                <input
                  id="dest-iata-input"
                  name="destIata"
                  type="text"
                  value={destDraft}
                  onChange={(event) => setDestDraft(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addCustomDestinations();
                    }
                  }}
                  placeholder="Ex.: CDG, JFK…"
                  maxLength={24}
                  spellCheck={false}
                  autoComplete="off"
                  className="tv-mini-input"
                />
                <button type="button" className="btn btn-ghost tv-mini-btn" onClick={addCustomDestinations}>
                  + Destino
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Linha de Controles Secundários */}
        <div className="tv-filter-controls">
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
            Deal Score ≥ 75
          </button>

          <div className="tv-inline-select">
            <label htmlFor="explore-min-score">Score mín.</label>
            <select
              id="explore-min-score"
              name="minDealScore"
              className="select tv-select-compact"
              value={filters.minDealScore ?? ""}
              onChange={(event) =>
                setFilters((prev) => ({
                  ...prev,
                  minDealScore: event.target.value === "" ? null : Number(event.target.value),
                }))
              }
            >
              <option value="">Qualquer</option>
              {hasCustomScoreOption ? (
                <option value={String(filters.minDealScore)}>≥ {filters.minDealScore} (personalizado)</option>
              ) : null}
              <option value="50">≥ 50 (Bom negócio)</option>
              <option value="75">≥ 75 (Ótimo achado)</option>
              <option value="85">≥ 85 (Achado raro)</option>
            </select>
          </div>

          <div className="tv-inline-select">
            <label htmlFor="explore-cabin">Cabine</label>
            <select
              id="explore-cabin"
              name="cabin"
              className="select tv-select-compact"
              value={filters.cabin}
              onChange={(event) =>
                setFilters((prev) => ({ ...prev, cabin: event.target.value as Cabin | "" }))
              }
            >
              <option value="">Todas</option>
              <option value="economy">Econômica</option>
              <option value="premium_economy">Premium Eco</option>
              <option value="business">Executiva</option>
              <option value="first">Primeira</option>
            </select>
          </div>

          <div className="tv-inline-select">
            <label htmlFor="explore-mode">Modalidade</label>
            <select
              id="explore-mode"
              name="mode"
              className="select tv-select-compact"
              value={filters.mode}
              onChange={(event) =>
                setFilters((prev) => ({
                  ...prev,
                  mode: event.target.value as ExploreFilters["mode"],
                }))
              }
            >
              <option value="both">Milhas + Dinheiro</option>
              <option value="award">Somente Milhas</option>
              <option value="cash">Somente Dinheiro</option>
            </select>
          </div>

          <div className="tv-inline-select">
            <label htmlFor="explore-verdict">Veredito</label>
            <select
              id="explore-verdict"
              name="verdict"
              className="select tv-select-compact"
              value={filters.verdict}
              onChange={(event) =>
                setFilters((prev) => ({ ...prev, verdict: event.target.value as Verdict | "" }))
              }
            >
              <option value="">Todos</option>
              <option value="MILES">VALE MILHAS</option>
              <option value="CASH">VALE DINHEIRO</option>
              <option value="HOLD">AGUARDAR</option>
            </select>
          </div>

          <label className="tv-checkbox-pill">
            <input
              type="checkbox"
              checked={filters.directOnly}
              onChange={(event) =>
                setFilters((prev) => ({ ...prev, directOnly: event.target.checked }))
              }
            />
            <span>Só diretos</span>
          </label>

          <button type="button" className="btn btn-ghost tv-mini-btn" onClick={resetFilters}>
            Limpar filtros
          </button>
        </div>

        {/* Programas de Fidelidade */}
        <div className="tv-program-row" role="group" aria-label="Filtrar por programa de milhas">
          <span className="tv-filter-label">Programas:</span>
          {PROGRAM_OPTIONS.map((program) => {
            const active = filters.programs.includes(program.id);
            return (
              <button
                key={program.id}
                type="button"
                className={`tv-chip-mini${active ? " is-active" : ""}`}
                aria-pressed={active}
                onClick={() => toggleProgram(program.id)}
              >
                {program.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Faixa de Status do Cache e Provedores */}
      <div className="tv-status-bar" aria-live="polite">
        <div className="tv-status-pills">
          <span
            className={`badge ${
              isProviderError
                ? "badge-danger"
                : isValidationError || isUnauthorizedError
                  ? "badge-warning"
                  : cache?.status === "fresh"
                    ? "badge-success"
                    : "badge-warning"
            }`}
            data-testid="cache-status-badge"
          >
            {isProviderError
              ? "PROVIDER_ERROR"
              : isValidationError
                ? "Filtro inválido"
                : isUnauthorizedError
                  ? "Sessão necessária"
                  : cache?.status === "fresh"
                    ? "Cache fresco"
                    : cache?.status === "stale"
                      ? "Cache em revalidação"
                      : "Cache inicial"}
          </span>

          <span className="tv-status-meta num" data-testid="cache-age-label">
            Idade do cache: <strong>{formatCacheAge(cache?.cacheAgeSec)}</strong>
          </span>

          {cache?.isSynthetic ? (
            <span className="badge badge-warning">Demonstração (PROVIDER_MODE=mock)</span>
          ) : null}

          <span className="tv-status-meta num" data-testid="results-count">
            {loading ? "Consultando…" : `${items.length} oferta(s) exibida(s)`}
          </span>
        </div>

        <div className="tv-status-actions">
          {cache?.isSynthetic || filters.simulateError ? (
            <button
              type="button"
              className={`tv-chip-mini${filters.simulateError ? " is-danger" : ""}`}
              onClick={() =>
                setFilters((prev) => ({ ...prev, simulateError: !prev.simulateError }))
              }
              data-testid="toggle-simulate-error"
            >
              {filters.simulateError ? "Desativar erro simulado" : "Simular PROVIDER_ERROR"}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost tv-mini-btn"
            onClick={() => void loadExplore({ ...filters, cursor: null }, false, false)}
            disabled={loading}
          >
            Atualizar
          </button>
        </div>
      </div>

      {/* Banner de Validação / Sessão separado de PROVIDER_ERROR */}
      {isValidationError || isUnauthorizedError ? (
        <div className="notice notice-warning" role="alert" data-testid="filter-error-banner">
          <div>
            <strong>{isValidationError ? "Confira os filtros informados" : "Autenticação necessária"}</strong>
            <p style={{ margin: "4px 0 0" }}>{httpError?.message}</p>
          </div>
          {isValidationError ? (
            <button type="button" className="btn btn-secondary" onClick={resetFilters}>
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
            className="btn btn-secondary"
            onClick={() =>
              setFilters((prev) => ({ ...prev, simulateError: false }))
            }
          >
            Tentar novamente
          </button>
        </div>
      ) : null}

      {/* Tabela Densa Responsiva */}
      <div className="panel tv-table-panel">
        <div className="table-wrap">
          <table className="table tv-explore-table" data-testid="explore-table">
            <thead>
              <tr>
                <th>Rota &amp; Data</th>
                <th>Cabine &amp; Programa</th>
                <th>Milhas vs. Dinheiro</th>
                <th>Deal Score</th>
                <th className="tv-col-action">Simular</th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="tv-empty-cell">
                    Carregando ofertas em cache…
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
                items.map((item) => {
                  const isAward = item.kind === "award";
                  const cashVal = isAward ? item.pricing.cashReferenceBrl : item.pricing.cashBrl;
                  return (
                    <tr
                      key={`${item.id}-${item.providerId}`}
                      className="tv-offer-row"
                      data-testid="explore-offer-row"
                    >
                      <td data-label="Rota & Data">
                        <div className="tv-route-cell">
                          <strong className="tv-route-code" translate="no">
                            {item.origin} → {item.destination}
                          </strong>
                          <span className="tv-route-date num">{formatShortDate(item.departDate)}</span>
                        </div>
                        <div className="tv-cell-sub">
                          <span translate="no">
                            {item.flightNumbers[0] ?? item.operatingCarriers[0] ?? "Voo"}
                          </span>
                          <span>
                            {item.stops === 0
                              ? "Direto"
                              : item.stops != null
                                ? `${item.stops} parada(s)`
                                : "Escalas n/d"}
                          </span>
                          <span className="num">{formatDuration(item.durationMin)}</span>
                        </div>
                      </td>

                      <td data-label="Cabine & Programa">
                        <div className="tv-cabin-cell">
                          <strong>{CABIN_LABELS[item.cabin]}</strong>
                          <span className="tv-program-tag">
                            {isAward ? item.programName ?? item.program ?? "Milhas" : "Tarifa paga"}
                          </span>
                        </div>
                        <div className="tv-cell-sub num">
                          {item.seatsAvailable != null ? `${item.seatsAvailable} assento(s)` : "Disponibilidade em cache"}
                        </div>
                      </td>

                      <td data-label="Milhas vs. Dinheiro">
                        <div className="tv-compare-cell">
                          <div className="tv-compare-numbers num">
                            {isAward ? (
                              <>
                                <span className="tv-miles-main">{formatMiles(item.pricing.miles)}</span>
                                <span className="tv-taxes-sub">
                                  + {formatBrl(item.pricing.taxesBrl, true)} taxas
                                </span>
                                <span className="tv-vs-sep">vs.</span>
                                <span className="tv-cash-ref">{formatBrl(cashVal, true)}</span>
                              </>
                            ) : (
                              <span className="tv-cash-main">{formatBrl(cashVal, true)}</span>
                            )}
                          </div>
                          <div className="tv-compare-verdict">
                            <span
                              className={`tv-verdict-pill is-${verdictTone(item.cpm.verdict)}`}
                              data-testid="verdict-badge"
                            >
                              {item.cpm.verdictLabelPtBr}
                            </span>
                            {item.cpm.achievedBrl != null ? (
                              <span className="tv-cpm-tag num">
                                {formatBrl(item.cpm.achievedBrl)}/1k
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      <td data-label="Deal Score">
                        <div className="tv-score-cell">
                          <span
                            className={`tv-score-num is-${scoreTone(item.dealScore.total)} num`}
                            data-testid="deal-score-value"
                          >
                            {item.dealScore.total}
                          </span>
                          <div className="tv-score-meta">
                            <div className="tv-score-bar" aria-hidden="true">
                              <div
                                className={`tv-score-bar-fill is-${scoreTone(item.dealScore.total)}`}
                                style={{ width: `${item.dealScore.total}%` }}
                              />
                            </div>
                            <span className="tv-score-label">{item.dealScore.label}</span>
                          </div>
                        </div>
                      </td>

                      <td className="tv-col-action" data-label="Simular">
                        <button
                          type="button"
                          className="btn btn-secondary tv-inspect-btn"
                          onClick={() => setSelectedItem(item)}
                          data-testid="open-drawer-btn"
                        >
                          Simular CPM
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
              className="btn btn-secondary"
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
    </section>
  );
}
