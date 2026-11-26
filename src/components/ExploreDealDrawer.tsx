"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FareItem } from "@/core/contracts";
import { benchmarkForProgram } from "@/core/cpm/benchmarks";
import { createExploreAlert, ensureOwnerSession, requestTelegramLink } from "@/lib/exploreApi";
import {
  CABIN_LABELS,
  defaultPointCostForItem,
  formatBrl,
  formatDuration,
  formatMiles,
  formatShortDate,
  scoreTone,
  simulateCpmForItem,
  verdictTone,
} from "./exploreHelpers";

interface Props {
  item: FareItem | null;
  initialPointCost?: number | null;
  onClose: () => void;
}

const SLIDER_PRESETS = [15, 17.5, 22, 26, 40, 60] as const;

export function ExploreDealDrawer({ item, initialPointCost, onClose }: Props) {
  const titleId = useId();
  const sliderId = useId();
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const sliderMax = useMemo(() => {
    const base = initialPointCost ?? (item ? defaultPointCostForItem(item) : 95);
    return Math.max(95, Math.ceil(base / 5) * 5);
  }, [initialPointCost, item]);

  const [pointCost, setPointCost] = useState<number>(20);
  const [alertState, setAlertState] = useState<
    | { status: "idle" }
    | { status: "saving" }
    | {
        status: "created";
        ruleName: string;
        deepLinkUrl: string | null;
        telegramNote: string;
        botCommand: string;
      }
    | { status: "error"; message: string }
  >({ status: "idle" });

  useEffect(() => {
    if (!item) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const base =
      initialPointCost != null && initialPointCost > 0
        ? initialPointCost
        : defaultPointCostForItem(item);
    setPointCost(Math.min(sliderMax, Math.max(10, base)));
    setAlertState({ status: "idle" });
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus();
    };
  }, [item, initialPointCost, sliderMax]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, onClose]);

  const simulation = useMemo(
    () => (item ? simulateCpmForItem(item, pointCost) : null),
    [item, pointCost],
  );

  const historyChart = useMemo(() => {
    if (!item) return null;
    const points = item.priceHistory
      .map((entry) => ({
        date: entry.observedAt.slice(0, 10),
        value: item.kind === "award" ? entry.miles : entry.cashBrl,
      }))
      .filter((entry): entry is { date: string; value: number } => entry.value != null && entry.value > 0);

    if (points.length < 2) {
      return { points, path: "", area: "", min: 0, max: 0, median: 0 };
    }

    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const span = Math.max(1, max - min);
    const width = 360;
    const height = 104;
    const padX = 8;
    const padY = 12;

    const coords = points.map((p, index) => {
      const x = padX + (index / (points.length - 1)) * (width - padX * 2);
      const y = height - padY - ((p.value - min) / span) * (height - padY * 2);
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...p };
    });

    const path = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
    const area = `${path} L${coords[coords.length - 1].x},${height - padY} L${coords[0].x},${height - padY} Z`;
    return { points: coords, path, area, min, max, median };
  }, [item]);

  if (!item || !simulation) return null;

  const programBenchmark = item.program ? benchmarkForProgram(item.program) : null;
  const liveScore = simulation.dealScore;

  async function handleCreateTelegramAlert() {
    if (!item || !simulation) return;
    setAlertState({ status: "saving" });

    // Garante cookie de sessão assinado antes das chamadas paralelas (mesmo ownerId em RLS)
    const session = await ensureOwnerSession();
    if (!session.ok && session.status === 401) {
      setAlertState({
        status: "error",
        message:
          session.message ??
          "Sessão autenticada necessária. Configure SESSION_SECRET no servidor para criar alertas.",
      });
      return;
    }

    const targetDate = item.departDate;
    const endDateObj = new Date(`${targetDate}T12:00:00Z`);
    endDateObj.setUTCDate(endDateObj.getUTCDate() + 14);
    const departTo = endDateObj.toISOString().slice(0, 10);

    const draft = {
      name: `${item.origin} → ${item.destination} (${CABIN_LABELS[item.cabin]}${item.programName ? ` · ${item.programName}` : ""})`,
      originIatas: [item.origin],
      destinationIatas: [item.destination],
      departFrom: targetDate,
      departTo,
      cabins: [item.cabin],
      mode: item.kind === "award" ? ("award" as const) : ("cash" as const),
      programs: item.program ? [item.program] : [],
      maxCashBrl: item.kind === "cash" && item.pricing.cashBrl ? Math.ceil(item.pricing.cashBrl) : null,
      maxMiles: item.kind === "award" && item.pricing.miles ? item.pricing.miles : null,
      minCpmBrl: null,
      userCpmCostBrl: item.kind === "award" ? simulation.pointCostBrl : null,
      minDealScore: Math.max(70, Math.min(90, liveScore.total - 5)),
      verdictFilter: simulation.verdict === "HOLD" ? [] : [simulation.verdict],
      directOnly: item.stops === 0,
      minSeats: 1,
      cooldownSeconds: 86400,
      isActive: true,
    };

    const [created, telegram] = await Promise.all([
      createExploreAlert(draft),
      requestTelegramLink(),
    ]);

    if (!created.ok) {
      setAlertState({ status: "error", message: created.message });
      return;
    }

    const botCommand = `/explorar ${item.origin}`;
    if (telegram.ok) {
      setAlertState({
        status: "created",
        ruleName: created.rule.name,
        deepLinkUrl: telegram.deepLinkUrl,
        telegramNote: `Regra salva e link assinado gerado para @${telegram.botUsername}.`,
        botCommand,
      });
      return;
    }

    setAlertState({
      status: "created",
      ruleName: created.rule.name,
      deepLinkUrl: null,
      telegramNote: `Regra salva no monitor. ${telegram.message}`,
      botCommand,
    });
  }

  return (
    <div className="tv-drawer-backdrop" onClick={onClose}>
      <aside
        ref={drawerRef}
        className="tv-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="tv-drawer-head">
          <div>
            <span className="eyebrow">Simulador CPM &amp; Histórico</span>
            <h2 id={titleId} className="tv-drawer-title">
              <span translate="no">
                {item.origin} → {item.destination}
              </span>{" "}
              · {formatShortDate(item.departDate)}
            </h2>
            <p className="muted tv-drawer-sub">
              {CABIN_LABELS[item.cabin]}
              {item.programName ? ` · ${item.programName}` : " · Tarifa em dinheiro"}
              {item.stops === 0 ? " · Direto" : item.stops != null ? ` · ${item.stops} parada(s)` : ""}
              {item.durationMin ? ` · ${formatDuration(item.durationMin)}` : ""}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="btn btn-ghost tv-drawer-close"
            onClick={onClose}
            aria-label="Fechar painel lateral"
          >
            ✕
          </button>
        </div>

        <div className="tv-drawer-body">
          {/* Resumo Veredito + Deal Score recalculados ao vivo */}
          <div className="tv-drawer-verdict-row">
            <div className={`tv-verdict-pill is-${verdictTone(simulation.verdict)}`} data-testid="drawer-verdict-pill">
              {simulation.verdictLabelPtBr}
            </div>
            <div className={`tv-score-pill is-${scoreTone(liveScore.total)} num`} data-testid="drawer-deal-score">
              Deal Score {liveScore.total}/100 · {liveScore.label}
            </div>
          </div>

          {item.isSynthetic ? (
            <div className="notice notice-info tv-compact-notice">
              <span>
                Dados sintéticos de demonstração (<code>PROVIDER_MODE=mock</code>). Nenhum dado pessoal ou scraping
                autenticado é utilizado.
              </span>
            </div>
          ) : null}

          {/* Slider em tempo real de custo do milheiro */}
          <section className="tv-drawer-card" aria-label="Simulador de custo do milheiro">
            <div className="tv-slider-head">
              <label htmlFor={sliderId} className="tv-slider-label">
                Seu custo do milheiro (R$/1.000 milhas)
              </label>
              <strong className="tv-slider-value num" data-testid="drawer-point-cost">
                {formatBrl(pointCost)}
              </strong>
            </div>

            <input
              id={sliderId}
              name="pointCostBrl"
              type="range"
              min={10}
              max={sliderMax}
              step={0.5}
              value={pointCost}
              onChange={(event) => setPointCost(Number(event.target.value))}
              className="tv-range"
              aria-valuemin={10}
              aria-valuemax={sliderMax}
              aria-valuenow={pointCost}
              aria-valuetext={`${formatBrl(pointCost)} por milheiro`}
            />

            <div className="tv-slider-presets">
              {programBenchmark != null ? (
                <button
                  type="button"
                  className={`tv-chip-mini${Math.abs(pointCost - programBenchmark) < 0.01 ? " is-active" : ""}`}
                  onClick={() => setPointCost(programBenchmark)}
                >
                  Ref. {item.programName} ({formatBrl(programBenchmark)})
                </button>
              ) : null}
              {SLIDER_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`tv-chip-mini${Math.abs(pointCost - preset) < 0.01 ? " is-active" : ""}`}
                  onClick={() => setPointCost(preset)}
                >
                  {formatBrl(preset)}
                </button>
              ))}
            </div>

            <div className="tv-sim-grid">
              <div className="tv-sim-metric">
                <span className="tv-sim-label">CPM realizado</span>
                <strong className="num" data-testid="drawer-cpm-achieved">
                  {simulation.achievedBrl != null ? `${formatBrl(simulation.achievedBrl)}/1k` : "—"}
                </strong>
              </div>
              <div className="tv-sim-metric">
                <span className="tv-sim-label">Custo c/ milhas + taxas</span>
                <strong className="num" data-testid="drawer-award-cost">
                  {formatBrl(simulation.awardEffectiveCostBrl)}
                </strong>
              </div>
              <div className="tv-sim-metric">
                <span className="tv-sim-label">Tarifa em dinheiro</span>
                <strong className="num">{formatBrl(simulation.cashReferenceBrl)}</strong>
              </div>
              <div className="tv-sim-metric">
                <span className="tv-sim-label">Economia líquida</span>
                <strong
                  className={`num ${
                    simulation.savingsBrl != null && simulation.savingsBrl > 0
                      ? "is-pos"
                      : simulation.savingsBrl != null && simulation.savingsBrl < 0
                        ? "is-neg"
                        : ""
                  }`}
                  data-testid="drawer-savings"
                >
                  {simulation.savingsBrl != null
                    ? `${simulation.savingsBrl > 0 ? "+" : ""}${formatBrl(simulation.savingsBrl)}${
                        simulation.savingsPct != null ? ` (${simulation.savingsPct > 0 ? "+" : ""}${simulation.savingsPct}%)` : ""
                      }`
                    : "—"}
                </strong>
              </div>
            </div>

            <p className="tv-sim-explain" aria-live="polite" data-testid="drawer-verdict-explain">
              <strong>{simulation.verdictLabelPtBr}:</strong> {simulation.explanation}
            </p>
          </section>

          {/* Detalhes da Oferta */}
          <section className="tv-drawer-card" aria-label="Detalhes da emissão">
            <h3>Comparação direta</h3>
            <dl className="tv-facts">
              <div>
                <dt>Milhas necessárias</dt>
                <dd className="num">{item.kind === "award" ? formatMiles(item.pricing.miles) : "—"}</dd>
              </div>
              <div>
                <dt>Taxas convertidas (BRL)</dt>
                <dd className="num">
                  {item.pricing.taxesBrl != null ? formatBrl(item.pricing.taxesBrl) : "—"}
                  {item.pricing.taxesOriginal && item.pricing.taxesOriginal.currency !== "BRL"
                    ? ` (${item.pricing.taxesOriginal.currency} ${item.pricing.taxesOriginal.amount.toFixed(2)} · PTAX ${item.pricing.fxRateUsed?.toFixed(2) ?? "—"})`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Voos / Operadora</dt>
                <dd translate="no">
                  {item.flightNumbers.length > 0
                    ? item.flightNumbers.join(" + ")
                    : item.operatingCarriers.join(", ") || "—"}
                </dd>
              </div>
              <div>
                <dt>Assentos disponíveis</dt>
                <dd className="num">{item.seatsAvailable ?? "Não informado"}</dd>
              </div>
            </dl>
          </section>

          {/* Histórico de Preço */}
          <section className="tv-drawer-card" aria-label="Histórico de preço da rota">
            <div className="tv-history-head">
              <h3>Histórico recente ({item.kind === "award" ? "Milhas" : "Dinheiro"})</h3>
              <span className="muted num">{historyChart?.points.length ?? 0} observações</span>
            </div>

            {historyChart && historyChart.points.length >= 2 ? (
              <>
                <svg
                  className="tv-sparkline"
                  viewBox="0 0 360 104"
                  role="img"
                  aria-label={`Histórico de ${historyChart.points.length} amostras, mínimo ${
                    item.kind === "award" ? formatMiles(historyChart.min) : formatBrl(historyChart.min)
                  } e máximo ${item.kind === "award" ? formatMiles(historyChart.max) : formatBrl(historyChart.max)}`}
                >
                  <path d={historyChart.area} className="tv-spark-area" />
                  <path d={historyChart.path} className="tv-spark-line" />
                </svg>
                <div className="tv-history-stats num">
                  <span>
                    Mín:{" "}
                    <strong>
                      {item.kind === "award" ? formatMiles(historyChart.min) : formatBrl(historyChart.min, true)}
                    </strong>
                  </span>
                  <span>
                    Mediana:{" "}
                    <strong>
                      {item.kind === "award"
                        ? formatMiles(historyChart.median)
                        : formatBrl(historyChart.median, true)}
                    </strong>
                  </span>
                  <span>
                    Máx:{" "}
                    <strong>
                      {item.kind === "award" ? formatMiles(historyChart.max) : formatBrl(historyChart.max, true)}
                    </strong>
                  </span>
                </div>
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Ainda coletando amostras históricas para esta rota e cabine.
              </p>
            )}
          </section>

          {/* Breakdown do Deal Score (recalculado ao vivo) */}
          <section className="tv-drawer-card" aria-label="Composição do Deal Score">
            <h3>Composição do Deal Score ({liveScore.total}/100)</h3>
            <div className="tv-breakdown-list">
              {[
                { label: "Eficiência CPM", value: Math.round(liveScore.breakdown.cpm * 10) / 10, max: 45 },
                {
                  label: "Desconto histórico",
                  value: Math.round(liveScore.breakdown.historical * 10) / 10,
                  max: item.kind === "cash" ? 70 : 25,
                },
                { label: "Qualidade do voo", value: liveScore.breakdown.quality, max: 20 },
                { label: "Disponibilidade", value: liveScore.breakdown.availability, max: 10 },
              ].map((row) => (
                <div key={row.label} className="tv-breakdown-row">
                  <span>{row.label}</span>
                  <div className="tv-bar-track" aria-hidden="true">
                    <div
                      className="tv-bar-fill"
                      style={{ width: `${Math.min(100, Math.round((row.value / row.max) * 100))}%` }}
                    />
                  </div>
                  <span className="num">
                    {row.value}/{row.max}
                  </span>
                </div>
              ))}
              {liveScore.breakdown.penalties > 0 ? (
                <p className="tv-penalty-note num">
                  Penalidades aplicadas: -{liveScore.breakdown.penalties} pts (taxas elevadas ou cabine mista).
                </p>
              ) : null}
            </div>
          </section>

          {/* Botão Criar alerta no Telegram */}
          <section className="tv-drawer-card tv-telegram-cta" aria-label="Alerta no Telegram">
            <button
              type="button"
              className="btn btn-primary tv-telegram-btn"
              onClick={handleCreateTelegramAlert}
              disabled={alertState.status === "saving"}
              data-testid="create-telegram-alert-btn"
            >
              {alertState.status === "saving" ? "Criando alerta…" : "Criar alerta no Telegram"}
            </button>

            <div aria-live="polite">
              {alertState.status === "created" ? (
                <div className="tv-alert-feedback is-ok" data-testid="telegram-alert-created">
                  <strong>Alerta criado:</strong> {alertState.ruleName}
                  <p>{alertState.telegramNote}</p>
                  <div className="tv-alert-actions">
                    {alertState.deepLinkUrl ? (
                      <a
                        href={alertState.deepLinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary"
                      >
                        Abrir no Telegram
                      </a>
                    ) : null}
                    <code className="tv-code-pill" translate="no">
                      {alertState.botCommand}
                    </code>
                  </div>
                </div>
              ) : null}

              {alertState.status === "error" ? (
                <div className="tv-alert-feedback is-err">{alertState.message}</div>
              ) : null}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
