"use client";

import { SALES_HORIZON_DAYS } from "@/core/search/query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RoutePair } from "@/components/AirportInput";
import { createQueryGate, type AppliedQuery } from "@/components/appliedQuery";
import { shortLabel } from "@/components/DatePicker";
import { ago } from "@/components/FareBadges";
import { brl } from "@/components/format";
import { PopularRoutes } from "@/components/PopularRoutes";
import { RouteLoader } from "@/components/RouteLoader";
import { SelectPopover } from "@/components/ui/SelectPopover";
import { buildFlexAlertDraft } from "@/components/assistantAlertDraft";
import { TelegramConnectSheet } from "@/components/TelegramConnect";
import { TelegramIcon } from "@/components/TelegramIcon";
import { rememberOrigin, useHomeAirport } from "@/components/useHomeAirport";
import {
  clampDayRange,
  emptyWindowHint,
  isInitialFlexLoading,
  mergeFlexResults,
  parseBoundedDays,
  type CollectState,
} from "./feriasStatus";
import type { FlexDay, FlexMonth, FlexResult, FlexWindow } from "@/core/flex/engine";
import { airlineName } from "@/core/partners/partners";

// Férias flexíveis: o usuário diz destino, meses possíveis e duração; a tela mostra a
// melhor janela de cada mês, as 5 melhores do período e o mapa de calor dos dias.
// Só preços reais: mês sem preço aparece vazio, com a opção de consultar.

interface Form {
  origin: string;
  destination: string;
  fromMonth: string;
  toMonth: string;
  minDays: number;
  maxDays: number;
  directOnly: boolean;
  maxPrice: string;
  weekdays: number[];
}

type Result = FlexResult & { onDemand: boolean };

interface CollectAnswer {
  refreshed?: boolean;
  message?: string;
  error?: string;
  result?: Result;
}

/** Pede às fontes os preços de `collectQs`. Não toca a tela. */
async function requestCollect(collectQs: string): Promise<CollectAnswer> {
  const res = await fetch(`/api/ferias/atualizar?${collectQs}`, { method: "POST" });
  const up = (await res.json()) as CollectAnswer;
  if (!res.ok) throw new Error(up.error ?? "falha");
  return up;
}

const SOURCE: Record<string, string> = {
  "serpapi-explore": "Google Voos (melhor janela)",
  "serpapi-google": "Google Voos",
  travelpayouts: "Tarifa pesquisada",
};
const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DURATIONS: { label: string; min: number; max: number }[] = [
  { label: "Fim de semana", min: 2, max: 4 },
  { label: "1 semana", min: 6, max: 9 },
  { label: "2 semanas", min: 13, max: 16 },
  { label: "2–3 semanas", min: 14, max: 21 },
  { label: "1 mês", min: 28, max: 31 },
];

const isPresetDuration = (min: number, max: number) => DURATIONS.some((d) => d.min === min && d.max === max);

function monthAdd(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const thisMonth = () => new Date().toISOString().slice(0, 7);
const monthName = (m: string, style: "short" | "long" = "short") => {
  const t = new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: style, year: "numeric" }).replace(/\./g, "").replace(" de ", "/");
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const monthShort = (m: string) => {
  const t = new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short" }).replace(/\./g, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** "LA" → LATAM; "LA/AF" → LATAM e Air France; "multi" → várias companhias. */
function carriers(code: string | null): string {
  if (!code) return "Companhia não informada";
  if (code.toLowerCase() === "multi") return "Várias companhias";
  return code.split("/").map((c) => airlineName(c)).join(" e ");
}
const sourcesLabel = (ids: string[]) => [...new Set(ids.map((s) => SOURCE[s] ?? s))].join(" + ");

function formFromParams(p: URLSearchParams): Form {
  const from = p.get("de_mes") ?? monthAdd(thisMonth(), 1);
  const { minDays, maxDays } = parseBoundedDays(p.get("min"), p.get("max"));
  return {
    origin: p.get("de") ?? "",
    destination: p.get("para") ?? "",
    fromMonth: from,
    toMonth: p.get("ate_mes") ?? monthAdd(from, 5),
    minDays,
    maxDays,
    directOnly: p.get("direto") === "1",
    maxPrice: p.get("teto") ?? "",
    weekdays: (p.get("dias") ?? "").split(",").filter(Boolean).map(Number),
  };
}

function toQuery(f: Form, override: Partial<Form> = {}): string {
  const g = { ...f, ...override };
  const q = new URLSearchParams({ de: g.origin, para: g.destination, de_mes: g.fromMonth, ate_mes: g.toMonth, min: String(g.minDays), max: String(g.maxDays) });
  if (g.directOnly) q.set("direto", "1");
  if (g.maxPrice) q.set("teto", g.maxPrice);
  if (g.weekdays.length) q.set("dias", g.weekdays.join(","));
  return q.toString();
}

export function FeriasClient() {
  const params = useSearchParams();
  const router = useRouter();
  // `form` é o que o cliente está editando; `result.query` é a consulta aplicada que a tela mostra
  const [form, setForm] = useState<Form>(() => formFromParams(params));
  const [gate] = useState(() => createQueryGate<Form>());
  const [result, setResult] = useState<{ query: AppliedQuery<Form>; data: Result } | null>(null);
  const data = result?.data ?? null;
  const [loading, setLoading] = useState(false);
  // coleta em segundo plano com estado explícito; `retry` repete só a última consulta (sem repetir sozinho e gastar cota)
  const [collecting, setCollecting] = useState<{ state: CollectState; message: string; retry?: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null); // mês em destaque
  const [selectedDay, setSelectedDay] = useState<string | null>(null); // dia clicado no heatmap
  const [customDaysOpen, setCustomDaysOpen] = useState(() => !isPresetDuration(form.minDays, form.maxDays));
  const [filtersOpen, setFiltersOpen] = useState(() => Boolean(form.directOnly || form.maxPrice || form.weekdays.length));
  const [watchOpen, setWatchOpen] = useState(false);
  const tried = useRef(new Set<string>());

  useHomeAirport(!params.get("de"), (code) => setForm((f) => (f.origin ? f : { ...f, origin: code })));

  const fetchResult = useCallback(async (qs: string) => {
    const res = await fetch(`/api/ferias?${qs}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Falha na busca");
    return body as Result;
  }, []);

  /**
   * Coleta `collectQs` (o período inteiro ou um mês) para a consulta aplicada `query` e, se trouxe dado,
   * relê o período inteiro dela. Se outra consulta for aplicada no meio, a resposta é descartada.
   */
  const collect = useCallback(
    async function collectNow(query: AppliedQuery<Form>, label: string, collectQs = query.qs): Promise<void> {
      if (!gate.isCurrent(query)) return;
      const retry = () => void collectNow(query, label, collectQs);
      setCollecting({ state: "running", message: label });
      const out = await gate.settle(
        query,
        requestCollect(collectQs).then(async (up) => ({
          up,
          fresh:
            up.result ??
            (up.refreshed ? await fetchResult(query.qs) : null),
        })),
      );
      if (out.status === "stale") return;
      if (out.status === "failed") {
        // os meses que já tinham preço continuam na tela: só a consulta nova falhou
        if (collectQs === query.qs) tried.current.delete(query.qs); // reenviar a mesma pesquisa volta a coletar
        setCollecting({ state: "error", message: "Não foi possível consultar as fontes agora.", retry });
        return;
      }
      const { up, fresh } = out.value;
      if (fresh) {
        setResult((prev) => ({
          query,
          data: mergeFlexResults(prev && prev.query === query ? prev.data : null, fresh),
        }));
      }
      // "atualizada há poucos minutos" é a proteção contra consultas repetidas, não um problema para o usuário
      const quiet = up.refreshed || (fresh && fresh.windows.length > 0) || /poucos minutos/.test(up.message ?? "");
      setCollecting(quiet ? null : { state: "done", message: up.message ?? "As fontes não encontraram preço novo agora.", retry });
    },
    [fetchResult, gate],
  );

  const run = useCallback(
    async (f: Form) => {
      const query = gate.apply(f, toQuery(f));
      setLoading(true);
      setError(null);
      setSelected(null);
      setSelectedDay(null);
      setCollecting(null); // a coleta (e o "Tentar de novo") era da consulta anterior
      const out = await gate.settle(query, fetchResult(query.qs));
      if (out.status === "stale") return; // outra consulta foi aplicada depois: esta resposta não mexe na tela
      setLoading(false);
      if (out.status === "failed") {
        setError(out.error instanceof Error ? out.error.message : "Falha na busca");
        setResult(null);
        return;
      }
      const willCollect = out.value.onDemand && !tried.current.has(query.qs);
      if (willCollect) {
        tried.current.add(query.qs);
        // Marca "running" no mesmo ciclo de render que `setResult` para nunca piscar estado vazio/erro.
        setCollecting({ state: "running", message: "Buscando as datas mais baratas do período…" });
      }
      setResult({ query, data: out.value });
      if (willCollect) {
        void collect(query, "Buscando as datas mais baratas do período…");
      }
    },
    [collect, fetchResult, gate],
  );

  useEffect(() => {
    if (params.get("de") && params.get("para")) void run(form);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[A-Z]{3}$/.test(form.origin)) {
      setError("Escolha o aeroporto de origem.");
      document.getElementById("ferias-origin")?.focus();
      return;
    }
    if (!/^[A-Z]{3}$/.test(form.destination)) {
      setError("Escolha o aeroporto de destino.");
      document.getElementById("ferias-dest")?.focus();
      return;
    }
    rememberOrigin(form.origin);
    router.replace(`/ferias?${toQuery(form)}`, { scroll: false });
    void run(form);
  }

  /** Consulta um mês da busca exibida (não do formulário, que pode estar em edição). */
  function queryMonth(month: string) {
    if (!result) return;
    const shown = result.query;
    void collect(shown, `Consultando ${monthName(month, "long")}…`, `${shown.qs}&mes=${encodeURIComponent(month)}`);
  }

  const months = useMemo(() => Array.from({ length: 13 }, (_, i) => monthAdd(thisMonth(), i)), []);
  const best = data?.windows[0] ?? null;
  const flexWatchDraft = useMemo(
    () =>
      data
        ? buildFlexAlertDraft({
            origin: data.query.origin,
            destination: data.query.destination,
            fromMonth: data.query.fromMonth,
            toMonth: data.query.toMonth,
            directOnly: data.query.directOnly,
            maxPrice: data.query.maxPrice,
            bestTotalBrl: best?.totalBrl ?? null,
          })
        : null,
    [data, best],
  );
  const selectedMonth = data?.months.find((m) => m.month === selected) ?? null;
  const selectedDayWindow = data?.days.find((d) => d.date === selectedDay)?.best ?? null;
  const activeFilterCount = (form.directOnly ? 1 : 0) + (form.maxPrice ? 1 : 0) + (form.weekdays.length > 0 ? 1 : 0);
  const stayLabel = form.minDays === form.maxDays ? `${form.minDays} dias` : `${form.minDays} a ${form.maxDays} dias`;
  const rangeSummary =
    form.fromMonth === form.toMonth
      ? monthName(form.fromMonth, "short")
      : `${monthShort(form.fromMonth)}–${monthName(form.toMonth, "short")}`;

  return (
    <>
      <form className="card flex-form" onSubmit={submit}>
        <div className="flex-route-band">
          <RoutePair idPrefix="ferias" origin={form.origin} destination={form.destination} onChange={(v) => setForm({ ...form, ...v })} />
        </div>

        <div className="flex-controls-grid">
          <fieldset className="flex-field flex-block">
            <div className="flex-block-head">
              <legend>Período da viagem</legend>
              <div className="flex-seg" role="group" aria-label="Atalhos de período">
                {[3, 6, 12].map((n) => {
                  const targetFrom = monthAdd(thisMonth(), 1);
                  const targetTo = monthAdd(thisMonth(), n);
                  const isOn = form.fromMonth === targetFrom && form.toMonth === targetTo;
                  return (
                    <button
                      key={n}
                      type="button"
                      className={`flex-seg-btn ${isOn ? "is-on" : ""}`}
                      aria-pressed={isOn}
                      onClick={() => setForm({ ...form, fromMonth: targetFrom, toMonth: targetTo })}
                    >
                      {n}m
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex-months">
              <div className="field">
                <label htmlFor="ferias-from-month">De</label>
                <SelectPopover
                  id="ferias-from-month"
                  ariaLabel="Mês inicial"
                  value={form.fromMonth}
                  minWidth={154}
                  options={months.map((m) => ({ value: m, label: monthName(m, "long") }))}
                  onChange={(val) =>
                    setForm({ ...form, fromMonth: val, toMonth: form.toMonth < val ? val : form.toMonth })
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="ferias-to-month">Até</label>
                <SelectPopover
                  id="ferias-to-month"
                  ariaLabel="Mês final"
                  value={form.toMonth}
                  minWidth={154}
                  options={months
                    .filter((m) => m >= form.fromMonth && m <= monthAdd(form.fromMonth, 11))
                    .map((m) => ({ value: m, label: monthName(m, "long") }))}
                  onChange={(val) => setForm({ ...form, toMonth: val })}
                />
              </div>
            </div>
          </fieldset>

          <fieldset className="flex-field flex-block">
            <div className="flex-block-head">
              <legend>
                Duração <span className="flex-stay-pill">{stayLabel}</span>
              </legend>
              <button
                type="button"
                className={`flex-custom-toggle ${customDaysOpen ? "is-on" : ""}`}
                aria-expanded={customDaysOpen}
                onClick={() => setCustomDaysOpen((v) => !v)}
              >
                {customDaysOpen ? "Fechar ajuste" : "Personalizar"}
              </button>
            </div>
            <div className="flex-presets">
              {DURATIONS.map((d) => {
                const isOn = form.minDays === d.min && form.maxDays === d.max;
                return (
                  <button
                    key={d.label}
                    type="button"
                    className={`flex-preset ${isOn ? "is-on" : ""}`}
                    aria-pressed={isOn}
                    onClick={() => setForm({ ...form, minDays: d.min, maxDays: d.max })}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
            {customDaysOpen && (
              <div className="flex-steppers">
                <DayStepper
                  id="ferias-min-days"
                  label="Mínimo de dias"
                  value={form.minDays}
                  onChange={(next) => setForm((f) => ({ ...f, ...clampDayRange(f, "min", next) }))}
                />
                <DayStepper
                  id="ferias-max-days"
                  label="Máximo de dias"
                  value={form.maxDays}
                  onChange={(next) => setForm((f) => ({ ...f, ...clampDayRange(f, "max", next) }))}
                />
              </div>
            )}
          </fieldset>
        </div>

        {filtersOpen && (
          <div className="flex-more-panel" id="ferias-more-panel">
            <div className="flex-more-body">
              <label className="flex-switch-chip">
                <input type="checkbox" checked={form.directOnly} onChange={(e) => setForm({ ...form, directOnly: e.target.checked })} />
                <span>Só voos diretos</span>
              </label>
              <label className="flex-teto">
                <span>Pagar no máximo (ida e volta)</span>
                <div className="flex-teto-wrap">
                  <span className="flex-teto-prefix" aria-hidden>R$</span>
                  <input
                    className="input flex-teto-input"
                    inputMode="numeric"
                    placeholder="Sem limite"
                    value={form.maxPrice}
                    onChange={(e) => setForm({ ...form, maxPrice: e.target.value.replace(/\D/g, "") })}
                  />
                </div>
              </label>
              <div className="flex-weekdays-field">
                <span className="flex-label">Sair somente em</span>
                <div className="chip-row flex-weekdays">
                  {WEEK.map((w, i) => {
                    const isOn = form.weekdays.includes(i);
                    return (
                      <button
                        key={w}
                        type="button"
                        className={`flex-preset flex-day-pill ${isOn ? "is-on" : ""}`}
                        aria-pressed={isOn}
                        onClick={() =>
                          setForm({
                            ...form,
                            weekdays: isOn ? form.weekdays.filter((x) => x !== i) : [...form.weekdays, i].sort(),
                          })
                        }
                      >
                        {w}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            {activeFilterCount > 0 && (
              <div className="flex-more-actions">
                <button
                  type="button"
                  className="flex-clear-filters"
                  onClick={() => setForm({ ...form, directOnly: false, maxPrice: "", weekdays: [] })}
                >
                  Limpar filtros
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex-footer">
          <button
            type="button"
            className={`flex-filter-toggle ${filtersOpen || activeFilterCount > 0 ? "is-active" : ""}`}
            aria-expanded={filtersOpen}
            aria-controls="ferias-more-panel"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
              <path d="M3 5h14M6 10h8M8.5 15h3" />
            </svg>
            <span>Filtros avançados</span>
            {activeFilterCount > 0 && <span className="flex-filter-badge">{activeFilterCount}</span>}
            <svg
              className={`flex-chevron ${filtersOpen ? "is-open" : ""}`}
              viewBox="0 0 20 20"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M5 7.5 10 12.5 15 7.5" />
            </svg>
          </button>

          <div className="flex-footer-cta">
            <span className="flex-live-summary">
              {rangeSummary} · {stayLabel}
            </span>
            <button className="btn btn-primary flex-submit" type="submit" disabled={loading}>
              {loading ? "Buscando…" : "Ver datas mais baratas"}
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="notice notice-warning" role="alert" style={{ marginTop: "var(--space-4)" }}>
          {error}
        </div>
      )}

      {loading && !data && form.origin && form.destination && (
        <div className="flex-results">
          <RouteLoader from={form.origin} to={form.destination} />
        </div>
      )}

      {!data && !loading && !error && (
        <PopularRoutes
          title="Rotas populares para férias"
          onSelect={(origin, destination) => {
            const next = { ...form, origin, destination };
            setForm(next);
            setError(null);
            rememberOrigin(origin);
            router.replace(`/ferias?${toQuery(next)}`, { scroll: false });
            void run(next);
          }}
        />
      )}

      {data?.days.some(day => day.status === "ainda_nao_a_venda") && (
        <p role="status">Parte do período está fora da janela de venda. Consideramos apenas viagens com ida e volta nos próximos {SALES_HORIZON_DAYS} dias.</p>
      )}
      {data?.coverageWarning && <p role="status">{data.coverageWarning}</p>}
      {data && (
        isInitialFlexLoading(data.windows.length > 0, collecting?.state ?? "idle") ? (
          <div className="flex-results">
            <RouteLoader from={data.query.origin} to={data.query.destination} />
            <p className="muted refresh-status" role="status">
              <span className="live-dot" aria-hidden />{" "}
              {collecting?.message ?? "Buscando as datas mais baratas do período…"}
            </p>
          </div>
        ) : (
        <div className="flex-results">
          {collecting && (
            <p className="muted refresh-status" role="status">
              {collecting.state === "running" && <span className="live-dot" aria-hidden />} {collecting.message}
              {collecting.state === "error" && collecting.retry && (
                <>
                  {" "}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={collecting.retry}>
                    Tentar de novo
                  </button>
                </>
              )}
            </p>
          )}

          <BestWindow
            best={best}
            data={data}
            collectState={collecting?.state ?? "idle"}
            onWatch={flexWatchDraft ? () => setWatchOpen(true) : undefined}
          />

          <section className="card flex-chart-card" aria-label="Melhor janela de cada mês">
            <div className="flex-section-head">
              <h2>Melhor janela de cada mês</h2>
              <span className="muted">
                Ida e volta por adulto, {data.query.minDays === data.query.maxDays ? `${data.query.minDays} dias` : `${data.query.minDays} a ${data.query.maxDays} dias`}
              </span>
            </div>
            <MonthChart months={data.months} selected={selected} onSelect={(m) => setSelected(m === selected ? null : m)} onQuery={queryMonth} busy={loading || collecting?.state === "running"} />
            {selectedMonth?.best && <WindowRow w={selectedMonth.best} q={data.query} highlight label={`Melhor de ${monthName(selectedMonth.month, "long")}`} />}
          </section>

          {data.windows.length > 0 && (
            <section className="card" aria-label={data.windows.length === 1 ? "A melhor janela encontrada" : "Melhores janelas encontradas"}>
              <div className="flex-section-head">
                <h2>{data.windows.length === 1 ? "A melhor janela encontrada" : `As ${data.windows.length} melhores janelas encontradas`}</h2>
              </div>
              <ol className="flex-top">
                {data.windows.map((w, i) => (
                  <li key={`${w.departDate}-${w.returnDate}`}>
                    <WindowRow w={w} q={data.query} rank={i + 1} />
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="card" aria-label="Mapa de preços por dia de saída">
            <div className="flex-section-head">
              <h2>Por dia de saída</h2>
              <span className="muted">
                {Math.round(data.coverage * 100)}% dos dias do período têm preço real · clique num dia para ver a janela
              </span>
            </div>
            <Heatmap
              days={data.days}
              months={data.months}
              selected={selected}
              selectedDay={selectedDay}
              onSelectDay={(date) => setSelectedDay((prev) => (prev === date ? null : date))}
            />
            {selectedDayWindow && (
              <WindowRow
                w={selectedDayWindow}
                q={data.query}
                highlight
                label={`Saída em ${shortLabel(selectedDayWindow.departDate)}`}
              />
            )}
          </section>
        </div>
        )
      )}

      {watchOpen && flexWatchDraft ? (
        <TelegramConnectSheet watchDraft={flexWatchDraft} onClose={() => setWatchOpen(false)} />
      ) : null}
    </>
  );
}

function DayStepper({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [focused, value]);

  function commit(raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      onChange(parsed);
      setDraft(String(Math.max(1, Math.min(45, parsed))));
    } else {
      setDraft(String(value));
    }
  }

  return (
    <div className="flex-stepper-field">
      <label htmlFor={id}>{label}</label>
      <div className="day-stepper">
        <button
          type="button"
          className="day-stepper-btn"
          aria-label={`Diminuir ${label.toLowerCase()}`}
          disabled={value <= 1}
          onClick={() => onChange(value - 1)}
        >
          −
        </button>
        <div className="day-stepper-value">
          <input
            id={id}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            className="day-stepper-input"
            aria-label={label}
            value={focused ? draft : String(value)}
            onFocus={() => {
              setFocused(true);
              setDraft(String(value));
            }}
            onChange={(e) => {
              // Mantém apenas o rascunho enquanto o usuário digita (ex.: "30"), aplicando o clamp no blur/Enter
              // para que o primeiro dígito ("3") não rebaixe o mínimo de dias antes do segundo dígito.
              const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
              setDraft(digits);
            }}
            onBlur={() => {
              setFocused(false);
              commit(draft);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") {
                e.preventDefault();
                onChange(value + 1);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                onChange(value - 1);
              } else if (e.key === "Enter") {
                commit(draft);
              }
            }}
          />
          <span className="day-stepper-unit" aria-hidden>
            {value === 1 ? "dia" : "dias"}
          </span>
        </div>
        <button
          type="button"
          className="day-stepper-btn"
          aria-label={`Aumentar ${label.toLowerCase()}`}
          disabled={value >= 45}
          onClick={() => onChange(value + 1)}
        >
          +
        </button>
      </div>
    </div>
  );
}

function BestWindow({
  best,
  data,
  collectState,
  onWatch,
}: {
  best: FlexWindow | null;
  data: Result;
  collectState: CollectState;
  onWatch?: () => void;
}) {
  if (!best) {
    const stay = data.query.minDays === data.query.maxDays ? `${data.query.minDays}` : `${data.query.minDays} a ${data.query.maxDays}`;
    return (
      <div className="card empty-state">
        <p>Ainda não encontramos preço real de ida e volta para ficar {stay} dias no período.</p>
        <p className="muted">{emptyWindowHint(collectState, data.onDemand)}</p>
        {onWatch && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onWatch}>
            <TelegramIcon size={15} /> Vigiar no Telegram
          </button>
        )}
      </div>
    );
  }
  return (
    <section className="card flex-best" aria-label="Melhor janela do período">
      <div className="flex-best-main">
        <div className="flex-best-route">
          <span className="flex-best-iata">{data.query.origin}</span>
          <svg className="flex-best-plane" viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden>
            <path d="M18 10.6 11.4 12l-2.1 5.2-1.6.3 1-5.1-4.1.7-1.4 1.9-1.1.2.6-3.1-.6-3.1 1.1.2 1.4 1.9 4.1.7-1-5.1 1.6.3 2.1 5.2 6.6 1.4c.7.2.7 1.2 0 1.4Z" />
          </svg>
          <span className="flex-best-iata">{data.query.destination}</span>
          <span className="flex-best-tag">Menor preço encontrado entre os dias consultados</span>
        </div>
        <h2>
          {shortLabel(best.departDate)} → {shortLabel(best.returnDate)} <span className="muted">· {best.days} dias</span>
        </h2>
        <p className="muted flex-best-meta">
          {carriers(best.carrier)} · {best.stops === 0 ? "direto" : best.stops != null ? `até ${best.stops} escala${best.stops > 1 ? "s" : ""}` : "escalas não informadas"} ·{" "}
          {best.ticket === "ida_e_volta" ? "bilhete único de ida e volta" : "2 bilhetes só de ida"}
        </p>
        <p className="muted flex-source">
          {sourcesLabel(best.sources)} · consultado {ago(best.observedAt)} · preço encontrado, disponibilidade não confirmada
        </p>
      </div>
      <div className="flex-best-price">
        <span className="price">{brl(best.totalBrl)}</span>
        <span className="muted">Cobertura de {Math.round(data.coverage * 100)}% dos dias do período</span>
        <span className="muted">ida e volta, por adulto</span>
        <Link className="btn btn-primary" href={`/busca?de=${data.query.origin}&para=${data.query.destination}&ida=${best.departDate}&volta=${best.returnDate}`}>
          Ver voos e preço de agora
        </Link>
        {onWatch && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onWatch}>
            <TelegramIcon size={15} /> Vigiar no Telegram
          </button>
        )}
      </div>
    </section>
  );
}

function WindowRow({ w, q, rank, highlight, label }: { w: FlexWindow; q: FlexResult["query"]; rank?: number; highlight?: boolean; label?: string }) {
  return (
    <div className={`flex-window ${highlight ? "is-highlight" : ""}`}>
      {rank && <span className="flex-rank">{rank}</span>}
      <div className="flex-window-main">
        {label && <span className="flex-window-label">{label}</span>}
        <strong>
          {shortLabel(w.departDate)} → {shortLabel(w.returnDate)}
        </strong>
        <span className="muted">
          {w.days} dias · {carriers(w.carrier)} · {w.ticket === "ida_e_volta" ? "bilhete único" : "2 bilhetes"} · {sourcesLabel(w.sources)}, {ago(w.observedAt)}
        </span>
      </div>
      <span className="flex-window-price">{brl(w.totalBrl)}</span>
      <Link className="btn btn-ghost btn-sm" href={`/busca?de=${q.origin}&para=${q.destination}&ida=${w.departDate}&volta=${w.returnDate}`}>
        Ver voos
      </Link>
    </div>
  );
}

function MonthChart(p: { months: FlexMonth[]; selected: string | null; onSelect: (m: string) => void; onQuery: (m: string) => void; busy: boolean }) {
  const prices = p.months.filter((m) => m.best).map((m) => m.best!.totalBrl);
  const max = Math.max(...prices, 1);
  const min = Math.min(...prices);
  return (
    <div className="month-chart" role="list">
      {p.months.map((m) => {
        const price = m.best?.totalBrl ?? null;
        const cheapest = price !== null && price === min;
        return (
          <div key={m.month} role="listitem" className={`month-col ${p.selected === m.month ? "is-selected" : ""}`}>
            <div className="month-plot">
              {price !== null ? (
                <button
                  type="button"
                  className={`month-bar ${cheapest ? "is-cheapest" : ""}`}
                  style={{ height: `${Math.max(8, (price / max) * 100)}%` }}
                  onClick={() => p.onSelect(m.month)}
                  aria-label={`${monthName(m.month, "long")}: a partir de ${brl(price)}, saindo em ${shortLabel(m.best!.departDate)}`}
                  title={`${monthName(m.month, "long")}: ${brl(price)} · ${shortLabel(m.best!.departDate)} → ${shortLabel(m.best!.returnDate)} (${m.best!.days} dias)`}
                >
                  {cheapest && <span className="month-bar-label">{brl(price)}</span>}
                </button>
              ) : m.status === "ainda_nao_a_venda" ? (
                <span className="month-empty is-not-on-sale" title="A viagem completa fica fora da janela de venda consultada">
                  fora da janela
                </span>
              ) : (
                <span className="month-empty">
                  sem preço
                  {m.status === "sem_dado" && (
                    <button type="button" className="month-query" onClick={() => p.onQuery(m.month)} disabled={p.busy} aria-label={`Consultar preços de ${monthName(m.month, "long")}`}>
                      Consultar
                    </button>
                  )}
                </span>
              )}
            </div>
            <span className="month-label">{monthShort(m.month)}</span>
            <span className="month-price">{price !== null ? brl(price) : "—"}</span>
          </div>
        );
      })}
    </div>
  );
}

function heatSummary(month: string, md: FlexDay[]): string {
  const priced = md.filter((d) => d.best);
  const name = monthName(month, "long");
  if (!priced.length) {
    const notOnSale = md.some((d) => d.status === "ainda_nao_a_venda");
    return `${name}: nenhum dia com preço${notOnSale ? " (ainda não à venda)" : ""}`;
  }
  const best = priced.reduce((a, b) => (b.best!.totalBrl < a.best!.totalBrl ? b : a));
  return `${name}: ${priced.length} de ${md.length} dias com preço; mais barato saindo ${shortLabel(best.date)}, ${brl(best.best!.totalBrl)}`;
}

/** Um quadrado por dia de saída; intensidade pelo preço (mais forte = mais barato). */
function Heatmap({
  days,
  months,
  selected,
  selectedDay,
  onSelectDay,
}: {
  days: FlexDay[];
  months: FlexMonth[];
  selected: string | null;
  selectedDay: string | null;
  onSelectDay: (date: string) => void;
}) {
  const prices = days.filter((d) => d.best).map((d) => d.best!.totalBrl).sort((a, b) => a - b);
  const q = (f: number) => prices[Math.min(prices.length - 1, Math.floor(prices.length * f))];
  const level = (v: number) => (prices.length < 4 ? 3 : v <= q(0.25) ? 4 : v <= q(0.5) ? 3 : v <= q(0.75) ? 2 : 1);
  return (
    <div className="heatmap">
      {months.map((m) => {
        const md = days.filter((d) => d.date.startsWith(m.month));
        const offset = new Date(`${m.month}-01T12:00:00`).getDay();
        return (
          <div key={m.month} className={`heat-month ${selected === m.month ? "is-selected" : ""}`}>
            <span className="heat-title" aria-hidden>{monthShort(m.month)}</span>
            <div className="heat-grid" role="group" aria-label={heatSummary(m.month, md)}>
              {Array.from({ length: offset }, (_, i) => (
                <span key={`e${i}`} />
              ))}
              {md.map((d) =>
                d.best ? (
                  <button
                    key={d.date}
                    type="button"
                    className={`heat-day lv${level(d.best.totalBrl)} is-clickable ${selectedDay === d.date ? "is-picked" : ""}`}
                    aria-pressed={selectedDay === d.date}
                    aria-label={`Sair ${shortLabel(d.date)}, volta ${shortLabel(d.best.returnDate)}, ${brl(d.best.totalBrl)}`}
                    title={`Sai ${shortLabel(d.date)} → volta ${shortLabel(d.best.returnDate)} (${d.best.days} dias): ${brl(d.best.totalBrl)}`}
                    onClick={() => onSelectDay(d.date)}
                  >
                    {Number(d.date.slice(-2))}
                  </button>
                ) : (
                  <span
                    key={d.date}
                    className={`heat-day is-${d.status}`}
                    title={`${shortLabel(d.date)}: ${d.status === "ainda_nao_a_venda" ? "ainda não à venda" : d.status === "passado" ? "já passou" : d.status === "fora_do_filtro" ? "fora dos dias escolhidos" : "sem preço"}`}
                  />
                ),
              )}
            </div>
          </div>
        );
      })}
      <div className="heat-legend" aria-hidden>
        <span>mais barato</span>
        <i className="heat-day lv4" />
        <i className="heat-day lv3" />
        <i className="heat-day lv2" />
        <i className="heat-day lv1" />
        <span>mais caro</span>
        <i className="heat-day is-sem_dado" />
        <span>sem preço</span>
        <i className="heat-day is-ainda_nao_a_venda" />
        <span>ainda não à venda</span>
      </div>
    </div>
  );
}
