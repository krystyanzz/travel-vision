"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FareItem, ParsedAlertDraft } from "@/core/contracts";
import { awardSearchResponseSchema, type AwardEvidence, type AwardOfferV2 } from "@/core/contracts/awards";
import { benchmarkForProgram } from "@/core/cpm/benchmarks";
import { airlineName } from "@/core/partners/partners";
import {
  createExploreAlert,
  ensureOwnerSession,
  requestTelegramLink,
  type TelegramLinkOutcome,
} from "@/lib/exploreApi";
import {
  alertSaveErrorMessage,
  buildBreakEvenView,
  defaultDrawerPointCost,
  buildExploreAlertDraft,
  describeAlertDraft,
  telegramLinkErrorMessage,
  toLocalCivilDate,
  type BreakEvenView,
} from "./dealDrawerHelpers";
import {
  CABIN_LABELS,
  formatBrl,
  formatDuration,
  formatMiles,
  formatShortDate,
  simulateCpmForItem,
} from "./exploreHelpers";
import { MAX_MILHEIRO_BRL, MIN_MILHEIRO_BRL, useSavedMilheiro } from "./userMilheiro";
import { CommunityReportMiniForm } from "./CommunityReportMiniForm";
import { useWallet } from "./useWallet";
import { computeTypicalCashSavings, computeWalletCoverageForOffer } from "./walletCoverage";

interface Props {
  item: FareItem | null;
  initialPointCost?: number | null;
  onClose: () => void;
}

const SLIDER_PRESETS = [15, 17.5, 22, 26, 40, 60] as const;

type TelegramLinkState =
  | { status: "linking" }
  | { status: "ready"; deepLinkUrl: string; botUsername: string }
  | { status: "failed"; message: string };

/** Criar alerta em duas etapas: resumo do que será salvo → confirmação explícita. */
type AlertFlow =
  | { step: "idle" }
  | { step: "preview"; today: string }
  | { step: "saving"; today: string; draft: ParsedAlertDraft }
  | { step: "error"; today: string; message: string }
  | { step: "saved"; ruleName: string; telegram: TelegramLinkState };

function telegramStateFrom(outcome: TelegramLinkOutcome): TelegramLinkState {
  return outcome.ok
    ? { status: "ready", deepLinkUrl: outcome.deepLinkUrl, botUsername: outcome.botUsername }
    : { status: "failed", message: telegramLinkErrorMessage(outcome) };
}

function BreakEvenPanel({ view }: { view: BreakEvenView }) {
  return (
    <div className="tv-breakeven" role="group" aria-label="Ponto de equilíbrio" data-testid="drawer-breakeven">
      {view.headline && view.cashBrl != null ? (
        <div className="tv-sim-grid">
          <div className="tv-sim-metric">
            <span className="tv-sim-label">Tarifa em dinheiro</span>
            <strong className="mono">{formatBrl(view.cashBrl)}</strong>
          </div>
          <div className="tv-sim-metric" aria-live="polite" aria-atomic="true">
            <span className="tv-sim-label">Ponto de equilíbrio</span>
            <strong className={view.kind === "ceiling" ? "mono" : undefined} data-testid="drawer-breakeven-value">
              {view.headline}
            </strong>
          </div>
        </div>
      ) : null}
      <p className="tv-breakeven-text" data-testid="drawer-breakeven-sentence">
        {view.sentence}
      </p>
      {view.taxNote ? <p className="tv-breakeven-note">{view.taxNote}</p> : null}
      {view.reference ? (
        view.reference.sameCabin ? (
          <div className="tv-breakeven-ref">
            <p className="tv-breakeven-ref-title">{view.reference.title}</p>
            <p>{view.reference.range}</p>
            {view.reference.fit ? <p>{view.reference.fit}</p> : null}
            <p className="tv-breakeven-ref-meta">{view.reference.caveat}</p>
            <p className="tv-breakeven-ref-link-row">
              <a
                href={view.reference.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="tv-breakeven-ref-link"
              >
                Consultar o programa<span className="visually-hidden"> (abre em nova aba)</span>
              </a>
            </p>
          </div>
        ) : (
          <details className="tv-breakeven-ref tv-other-cabin-ref">
            <summary className="tv-breakeven-ref-title">{view.reference.title}</summary>
            <p>{view.reference.range}</p>
            <p className="tv-breakeven-ref-meta">{view.reference.caveat}</p>
            <p className="tv-breakeven-ref-link-row">
              <a
                href={view.reference.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="tv-breakeven-ref-link"
              >
                Consultar o programa<span className="visually-hidden"> (abre em nova aba)</span>
              </a>
            </p>
          </details>
        )
      ) : null}
    </div>
  );
}

const observedTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function evidenceLabel(evidence: AwardEvidence) {
  switch (evidence.level) {
    case "confirmed":
    case "cached": {
      const status = evidence.level === "confirmed" ? "Resgate disponível na consulta" : "Observação em cache";
      return `${status} · Fonte licenciada (${evidence.providerId}) · ${observedTime.format(new Date(evidence.observedAt))}`;
    }
    case "community_report":
      return `Relatado pela comunidade · sem assento garantido · ${evidence.reportCount} ${evidence.reportCount === 1 ? "relato" : "relatos"}${evidence.corroborated ? " · corroborado" : ""}`;
    case "chart_estimate":
      return "Faixa estimada por tabela · sem assento garantido";
    case "inventory_signal":
      return "Sinal de inventário · sem assento garantido";
  }
}

function coverageLabel(offer: AwardOfferV2, coverage: NonNullable<ReturnType<typeof computeWalletCoverageForOffer>>) {
  const { sourceName, balance, directMiles, isTransfer, missing } = coverage;
  const unit = isTransfer ? "pts" : "milhas";
  const sources = `${sourceName} (${balance.toLocaleString("pt-BR")} ${unit})`;
  const balanceLabel = isTransfer && directMiles > 0
    ? `${sources} + ${formatMiles(directMiles)} em ${offer.programName}` : sources;
  if (missing > 0) {
    return `${balanceLabel} · faltam ${missing.toLocaleString("pt-BR")} ${unit} em ${sourceName}${offer.milesRange ? " para o teto da faixa" : ""}.`;
  }
  const target = offer.evidence.level === "chart_estimate" ? "da faixa estimada" : "das milhas indicadas";
  return `Seu saldo cobre 100% ${target}${isTransfer ? " com transferência" : ""} · ${balanceLabel}.`;
}

function AwardRedemptions({ item }: { item: FareItem }) {
  const { origin, destination, cabin, departDate } = item;
  const { loaded, entries } = useWallet();
  const [revision, setRevision] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [offers, setOffers] = useState<AwardOfferV2[] | null>(null);
  const [error, setError] = useState("");
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError("");
      setOffers(null);
      const params = new URLSearchParams({ origin, destination, cabin, departDate });
      try {
        const response = await fetch(`/api/v2/awards/search?${params}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const result = awardSearchResponseSchema.parse(await response.json());
        if (!controller.signal.aborted) setOffers(result.items);
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível consultar os resgates agora.");
      }
    }
    void load();
    return () => controller.abort();
  }, [origin, destination, cabin, departDate, revision]);

  const refresh = () => setRevision(value => value + 1);
  const today = new Date();
  return (
    <section className="tv-drawer-card" aria-labelledby={headingId}
      style={{ minWidth: 0, overflowWrap: "anywhere", background: "var(--surface)", color: "var(--text)", fontSize: 14 }}>
      <h3 id={headingId}>Resgate com milhas e seus pontos</h3>
      {error ? (
        <div role="status">{error} <button className="btn btn-ghost" type="button" style={{ minHeight: 44 }} onClick={refresh}>Tentar novamente</button></div>
      ) : offers === null ? <span role="status">Consultando resgates…</span>
        : offers.length === 0 ? <span role="status">Nenhum resgate encontrado para esta data e cabine.</span> : null}
      {(showAll ? offers : offers?.slice(0, 3))?.map(offer => {
        const coverage = computeWalletCoverageForOffer(offer, entries, today);
        return (
          <div key={offer.id} style={{ display: "grid", gap: 4, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <strong>{offer.programName}</strong>
            <span>{offer.milesRange ? `${offer.milesRange.min.toLocaleString("pt-BR")}–${formatMiles(offer.milesRange.max)}` : formatMiles(offer.miles)}
              {offer.taxesBrl === null ? " · taxas não informadas" : ` + ${formatBrl(offer.taxesBrl)} em taxas`}</span>
            <span className={offer.evidence.level === "confirmed" || offer.evidence.level === "cached" ? "xp-award-status" : "tv-ref-estimate-tag"}
              style={{ justifySelf: "start", fontSize: 13 }}>{evidenceLabel(offer.evidence)}</span>
            {coverage && <span>{coverageLabel(offer, coverage)}</span>}
          </div>
        );
      })}
      {offers && offers.length > 3 && (
        <button className="btn btn-secondary" type="button" style={{ minHeight: 44 }} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? "Mostrar menos" : `Ver todos os resgates (${offers.length})`}
        </button>
      )}
      {loaded && entries.length === 0 && (
        <Link href="/carteira" style={{ display: "flex", alignItems: "center", minHeight: 44, color: "var(--accent)" }}>
          Adicionar saldo à minha carteira
        </Link>
      )}
      <CommunityReportMiniForm route={item} onChange={refresh} />
    </section>
  );
}

export function ExploreDealDrawer({ item, initialPointCost, onClose }: Props) {
  const titleId = useId();
  const sliderId = useId();
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const createAlertButtonRef = useRef<HTMLButtonElement | null>(null);
  const previewHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const savedHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const telegramLinkRef = useRef<HTMLAnchorElement | null>(null);
  /** Interrompe um envio quando o painel troca de oferta ou fecha no meio do caminho. */
  const alertRequestRef = useRef(0);

  const { savedMilheiro, setSavedMilheiro } = useSavedMilheiro();

  const sliderMax = useMemo(() => {
    const base = initialPointCost ?? savedMilheiro ?? (item ? defaultDrawerPointCost(item) : 95);
    return Math.max(95, Math.min(MAX_MILHEIRO_BRL, Math.ceil(base / 5) * 5));
  }, [initialPointCost, savedMilheiro, item]);

  const [pointCost, setPointCost] = useState<number>(20);
  const [alertFlow, setAlertFlow] = useState<AlertFlow>({ step: "idle" });
  // Outra oferta (ou painel fechado): o alerta recomeça já neste render, sem exibir o estado da oferta anterior.
  const [alertFlowItem, setAlertFlowItem] = useState<FareItem | null>(item);
  if (alertFlowItem !== item) {
    setAlertFlowItem(item);
    setAlertFlow({ step: "idle" });
  }

  useEffect(() => {
    if (!item) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const base =
      initialPointCost != null && initialPointCost > 0
        ? initialPointCost
        : savedMilheiro != null
          ? savedMilheiro
          : defaultDrawerPointCost(item);
    setPointCost(Math.min(sliderMax, Math.max(MIN_MILHEIRO_BRL, base)));
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus();
    };
  }, [item, initialPointCost, savedMilheiro, sliderMax]);

  // Painel fechado ou outra oferta: um envio pendente para antes de criar a regra.
  useEffect(
    () => () => {
      alertRequestRef.current += 1;
    },
    [item],
  );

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
    const median = (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
    const span = Math.max(1, max - min);
    const width = 360;
    const height = 96;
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
  const isAward = item.kind === "award";
  const typicalSavings = isAward || item.isSynthetic || item.availability === "mock"
    ? null : computeTypicalCashSavings(item.priceHistory, item.pricing.cashBrl);
  // Tarifa em dinheiro não tem milhas reais: no lugar de campos vazios, o teto em milhas que faria o resgate valer.
  const breakEven = isAward ? null : buildBreakEvenView(item, pointCost);
  const carrierNames = [...new Set(item.operatingCarriers.map((c) => airlineName(c)).filter(Boolean))];
  const flightCodes = item.flightNumbers.length > 0 ? item.flightNumbers.join(" + ") : item.operatingCarriers.join(", ");
  const flightLabel =
    carrierNames.length > 0 && flightCodes && !carrierNames.every((n) => flightCodes.includes(n))
      ? `${carrierNames.join(", ")} · ${flightCodes}`
      : flightCodes;
  const searchParams = new URLSearchParams({
    de: item.origin,
    para: item.destination,
    ida: item.departDate,
  });
  if (item.returnDate) searchParams.set("volta", item.returnDate);
  if (item.cabin && item.cabin !== "economy") searchParams.set("cabine", item.cabin);
  const searchHref = `/busca?${searchParams.toString()}`;

  // O resumo mostrado é gerado do mesmo rascunho que vai para a API; durante o envio, do rascunho enviado.
  const alertDraft =
    alertFlow.step === "saving"
      ? alertFlow.draft
      : alertFlow.step === "preview" || alertFlow.step === "error"
        ? buildExploreAlertDraft(
            {
              item,
              verdict: simulation.verdict,
              dealScore: liveScore.total,
              pointCostBrl: simulation.pointCostBrl,
            },
            alertFlow.today,
          )
        : null;
  const alertPreview = alertDraft
    ? describeAlertDraft(alertDraft, {
        programName: item.programName,
        currentDealScore: liveScore.total,
        offerDepartDate: item.departDate,
      })
    : null;
  const savingAlert = alertFlow.step === "saving";

  function openAlertPreview() {
    flushSync(() => setAlertFlow({ step: "preview", today: toLocalCivilDate(new Date()) }));
    previewHeadingRef.current?.focus();
  }

  function closeAlertPreview() {
    if (savingAlert) return;
    flushSync(() => setAlertFlow({ step: "idle" }));
    createAlertButtonRef.current?.focus();
  }

  async function confirmAlert() {
    if (!alertDraft || (alertFlow.step !== "preview" && alertFlow.step !== "error")) return;
    const { today } = alertFlow;
    const draft = alertDraft;
    const request = ++alertRequestRef.current;
    // Só conclui o envio que ainda está na tela: trocar de oferta descarta o resultado em vez de atribuí-lo a outra.
    const settle = (next: AlertFlow) =>
      setAlertFlow((prev) => (prev.step === "saving" && prev.draft === draft ? next : prev));
    setAlertFlow({ step: "saving", today, draft });

    const session = await ensureOwnerSession();
    if (request !== alertRequestRef.current) return;
    if (!session.ok && session.status === 401) {
      settle({ step: "error", today, message: alertSaveErrorMessage({ status: 401 }) });
      return;
    }

    const [created, telegram] = await Promise.all([createExploreAlert(draft), requestTelegramLink()]);
    if (request !== alertRequestRef.current) return;
    if (!created.ok) {
      // Nunca dizer que criou: a regra não existe (ou não deu para confirmar) e o resumo continua aberto.
      settle({ step: "error", today, message: alertSaveErrorMessage(created) });
      return;
    }

    flushSync(() => settle({ step: "saved", ruleName: created.rule.name, telegram: telegramStateFrom(telegram) }));
    savedHeadingRef.current?.focus();
  }

  // Refaz só o link de vínculo: repetir a criação duplicaria a regra.
  async function retryTelegramLink() {
    if (alertFlow.step !== "saved" || alertFlow.telegram.status === "linking") return;
    const request = alertRequestRef.current;
    setAlertFlow((prev) => (prev.step === "saved" ? { ...prev, telegram: { status: "linking" } } : prev));
    const outcome = await requestTelegramLink();
    if (request !== alertRequestRef.current) return;
    const telegram = telegramStateFrom(outcome);
    flushSync(() => setAlertFlow((prev) => (prev.step === "saved" ? { ...prev, telegram } : prev)));
    if (telegram.status === "ready") telegramLinkRef.current?.focus();
  }

  return (
    <div className="tv-drawer-backdrop" onClick={onClose}>
      <style>{`
        .tv-drawer :is(button, summary, .btn, .tv-ref-link, .tv-range) { min-height: 44px; }
        .tv-drawer .tv-drawer-close { width: 44px; }
        .tv-drawer .tv-breakeven-ref-link { display: inline-flex; min-height: 44px; align-items: center; }
        .tv-drawer :is(.tv-drawer-sub, .btn-sm, .tv-breakeven-note, .tv-breakeven-ref p,
          .tv-breakeven-ref-title, .tv-breakeven-ref-meta, .tv-drawer-history-note, .tv-history-stats,
          .tv-slider-label, .tv-pop-chip, .tv-sim-label, .tv-sim-explain, .tv-milheiro-save, .tv-ref-link,
          .tv-code-pill, .tv-alert-preview-lead, .tv-alert-preview-note, .tv-alert-preview-row,
          .tv-alert-preview-hint, .tv-alert-preview-warn) { font-size: max(13px, .8125rem); }
      `}</style>
      <aside
        ref={drawerRef}
        className="tv-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="tv-drawer-head">
          <div className="tv-drawer-head-info">
            <h2 id={titleId} className="tv-drawer-title">
              <span className="mono" translate="no">
                {item.origin} → {item.destination}
              </span>
              <span className="tv-drawer-sep" aria-hidden="true">
                ·
              </span>
              <span className="mono">{formatShortDate(item.departDate)}</span>
            </h2>
            <p className="muted tv-drawer-sub">
              {CABIN_LABELS[item.cabin]}
              {item.programName ? ` · ${item.programName}` : " · Tarifa paga"}
              {item.stops === 0 ? " · Direto" : item.stops != null ? ` · ${item.stops} ${item.stops === 1 ? "parada" : "paradas"}` : ""}
              {item.durationMin ? ` · ${formatDuration(item.durationMin)}` : ""}
              {item.isSynthetic || item.availability === "mock" ? " · Demonstração" : null}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="btn btn-secondary btn-sm tv-drawer-close"
            onClick={onClose}
            aria-label="Fechar painel lateral"
          >
            ✕
          </button>
        </div>

        <div className="tv-drawer-body">
          <section className="tv-drawer-card" aria-label="Resumo e comparação da oferta">
            {isAward ? (
              <>
                <div className="tv-verdict-hero" aria-live="polite">
                  <strong
                    className={`tv-verdict-hero-label${
                      simulation.verdict === "MILES"
                        ? " is-miles"
                        : simulation.verdict === "CASH"
                          ? " is-cash"
                          : ""
                    }`}
                    data-testid="drawer-verdict-label"
                  >
                    {simulation.verdictLabelPtBr}
                  </strong>
                  <p className="tv-sim-explain" data-testid="drawer-verdict-explain">
                    {simulation.explanation}
                  </p>
                </div>

                <div className="tv-sim-grid">
                  <div className="tv-sim-metric">
                    <span className="tv-sim-label">Valor obtido por milheiro</span>
                    <strong className="mono" data-testid="drawer-cpm-achieved">
                      {simulation.achievedBrl != null ? `${formatBrl(simulation.achievedBrl)}/1k` : "—"}
                    </strong>
                  </div>
                  <div className="tv-sim-metric">
                    <span className="tv-sim-label">Milhas + taxas</span>
                    <strong className="mono" data-testid="drawer-award-cost">
                      {formatBrl(simulation.awardEffectiveCostBrl)}
                    </strong>
                  </div>
                  <div className="tv-sim-metric">
                    <span className="tv-sim-label">Tarifa em dinheiro</span>
                    <strong className="mono">{formatBrl(simulation.cashReferenceBrl)}</strong>
                  </div>
                  <div className="tv-sim-metric">
                    <span className="tv-sim-label">Economia líquida</span>
                    <strong
                      className={`mono ${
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
              </>
            ) : breakEven ? (
              <BreakEvenPanel view={breakEven} />
            ) : null}

            <details className="tv-milheiro-adjust">
              <summary className="tv-milheiro-adjust-summary">
                <span>
                  {savedMilheiro != null && Math.abs(pointCost - savedMilheiro) < 0.01
                    ? "Seu milheiro · ajustar"
                    : item.programName
                      ? `Milheiro de referência ${item.programName} · usar o meu`
                      : "Ajustar meu custo do milheiro"}
                </span>
                <strong className="tv-slider-value mono" data-testid="drawer-point-cost">
                  {formatBrl(pointCost)}
                </strong>
              </summary>

              <div className="tv-milheiro-adjust-body">
                <div className="tv-slider-head">
                  <label htmlFor={sliderId} className="tv-slider-label">
                    Seu custo do milheiro (R$/1.000 mi)
                  </label>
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
                  {savedMilheiro != null ? (
                    <button
                      type="button"
                      className={`tv-pop-chip mono${Math.abs(pointCost - savedMilheiro) < 0.01 ? " is-active" : ""}`}
                      onClick={() => setPointCost(savedMilheiro)}
                    >
                      Meu milheiro ({formatBrl(savedMilheiro)})
                    </button>
                  ) : null}
                  {programBenchmark != null ? (
                    <button
                      type="button"
                      className={`tv-pop-chip mono${Math.abs(pointCost - programBenchmark) < 0.01 ? " is-active" : ""}`}
                      onClick={() => setPointCost(programBenchmark)}
                    >
                      Ref. {item.programName} ({formatBrl(programBenchmark)})
                    </button>
                  ) : null}
                  {SLIDER_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`tv-pop-chip mono${Math.abs(pointCost - preset) < 0.01 ? " is-active" : ""}`}
                      onClick={() => setPointCost(preset)}
                    >
                      {formatBrl(preset)}
                    </button>
                  ))}
                </div>

                <div className="tv-milheiro-save">
                  {savedMilheiro != null && Math.abs(pointCost - savedMilheiro) < 0.01 ? (
                    <>
                      <span className="muted">Usando seu milheiro salvo em todo o site.</span>
                      <button
                        type="button"
                        className="tv-ref-link"
                        onClick={() => {
                          setSavedMilheiro(null);
                          setPointCost(defaultDrawerPointCost(item));
                        }}
                      >
                        Restaurar referência
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="tv-ref-link"
                      onClick={() => setSavedMilheiro(pointCost)}
                      data-testid="drawer-save-milheiro"
                    >
                      Salvar {formatBrl(pointCost)} como meu milheiro no site
                    </button>
                  )}
                </div>
              </div>
            </details>
          </section>

          <AwardRedemptions key={`${item.id}/${item.origin}/${item.destination}/${item.cabin}/${item.departDate}`} item={item} />

          {/* Detalhes da Oferta */}
          {isAward ? (
            <section className="tv-drawer-card" aria-label="Detalhes da emissão">
              <h3>Comparação direta</h3>
              <dl className="tv-facts">
                <div>
                  <dt>Milhas necessárias</dt>
                  <dd className="mono">{formatMiles(item.pricing.miles)}</dd>
                </div>
                <div>
                  <dt>Taxas convertidas (BRL)</dt>
                  <dd className="mono">
                    {item.pricing.taxesBrl != null ? formatBrl(item.pricing.taxesBrl) : "—"}
                    {item.pricing.taxesOriginal && item.pricing.taxesOriginal.currency !== "BRL"
                      ? ` (${item.pricing.taxesOriginal.currency} ${item.pricing.taxesOriginal.amount.toFixed(2)} · PTAX ${item.pricing.fxRateUsed?.toFixed(2) ?? "—"})`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt>Voos / Operadora</dt>
                  <dd className="mono" translate="no">
                    {flightLabel || "—"}
                  </dd>
                </div>
                <div>
                  <dt>Assentos disponíveis</dt>
                  <dd className="mono">{item.seatsAvailable ?? "Não informado"}</dd>
                </div>
              </dl>
            </section>
          ) : flightLabel || item.seatsAvailable != null ? (
            <section className="tv-drawer-card" aria-label="Detalhes do voo">
              <h3>Detalhes do voo</h3>
              <dl className="tv-facts">
                {flightLabel ? (
                  <div>
                    <dt>Voos / Operadora</dt>
                    <dd className="mono" translate="no">
                      {flightLabel}
                    </dd>
                  </div>
                ) : null}
                {item.seatsAvailable != null ? (
                  <div>
                    <dt>Assentos disponíveis</dt>
                    <dd className="mono">{item.seatsAvailable}</dd>
                  </div>
                ) : null}
              </dl>
            </section>
          ) : null}

          {/* Histórico de Preço */}
          {historyChart && historyChart.points.length >= 2 ? (
            <section className="tv-drawer-card" aria-label="Histórico de preço da rota">
              <div className="tv-history-head">
                <h3>Histórico recente ({item.kind === "award" ? "Milhas" : "Dinheiro"})</h3>
                <span className="muted mono">{historyChart.points.length} obs.</span>
              </div>
              {typicalSavings && <span style={{ fontSize: 13, color: "var(--accent)" }}>{typicalSavings.labelPtBr}</span>}
              {historyChart.min === historyChart.max ? (
                <p className="tv-drawer-history-note muted">
                  Preço estável em{" "}
                  <strong className="mono">
                    {item.kind === "award" ? formatMiles(historyChart.min) : formatBrl(historyChart.min, true)}
                  </strong>{" "}
                  nas últimas {historyChart.points.length} coletas.
                </p>
              ) : (
                <>
                  <svg
                    className="tv-sparkline"
                    viewBox="0 0 360 96"
                    role="img"
                    aria-label={`Histórico de ${historyChart.points.length} amostras, mínimo ${
                      item.kind === "award" ? formatMiles(historyChart.min) : formatBrl(historyChart.min)
                    } e máximo ${item.kind === "award" ? formatMiles(historyChart.max) : formatBrl(historyChart.max)}`}
                  >
                    <path d={historyChart.area} className="tv-spark-area" />
                    <path d={historyChart.path} className="tv-spark-line" />
                  </svg>
                  <div className="tv-history-stats mono">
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
              )}
            </section>
          ) : (
            <p className="tv-drawer-history-note muted">
              Histórico em formação: ainda coletando amostras suficientes para esta rota e cabine.
            </p>
          )}

          {/* Ações diretas: seguir para a busca + alerta no Telegram */}
          <section className="tv-drawer-card" aria-label="Próximo passo">
            {alertFlow.step === "idle" ? (
              <div className="tv-drawer-cta-stack">
                {!isAward ? (
                  <Link href={searchHref} className="btn btn-primary tv-telegram-btn" onClick={onClose}>
                    Ver voos de {formatShortDate(item.departDate)} na Busca →
                  </Link>
                ) : null}
                <button
                  ref={createAlertButtonRef}
                  type="button"
                  className={`btn ${isAward ? "btn-primary" : "btn-secondary"} tv-telegram-btn`}
                  onClick={openAlertPreview}
                  data-testid="create-telegram-alert-btn"
                >
                  Me avise sobre esta rota
                </button>
              </div>
            ) : null}

            {alertFlow.step === "preview" || alertFlow.step === "saving" || alertFlow.step === "error" ? (
              <div className="tv-alert-preview" aria-busy={savingAlert} data-testid="alert-preview">
                <h3 ref={previewHeadingRef} tabIndex={-1} className="tv-alert-preview-title">
                  Confira o alerta antes de salvar
                </h3>
                {alertPreview ? (
                  <>
                    <p className="tv-alert-preview-lead">
                      O Travel Vision avisa no Telegram quando aparecer uma tarifa que atenda a tudo isto:
                    </p>
                    <dl className="tv-alert-preview-list">
                      {alertPreview.rows.map((row) => (
                        <div key={row.label} className="tv-alert-preview-row">
                          <dt>{row.label}</dt>
                          <dd>
                            <span className="tv-alert-preview-value">{row.value}</span>
                            {row.hint ? <span className="tv-alert-preview-hint">{row.hint}</span> : null}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {alertPreview.warnings.map((warning) => (
                      <p key={warning} className="tv-alert-preview-warn">
                        {warning}
                      </p>
                    ))}
                    <p className="tv-alert-preview-note">
                      Os avisos só chegam com o Telegram vinculado. O link aparece logo depois de salvar.
                    </p>
                  </>
                ) : (
                  <p className="tv-alert-preview-warn">
                    A data desta oferta já passou, então não dá para criar um alerta para ela.
                  </p>
                )}
                <div className="tv-alert-preview-actions">
                  {alertPreview ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={confirmAlert}
                      aria-disabled={savingAlert}
                      data-testid="confirm-telegram-alert-btn"
                    >
                      {savingAlert ? "Criando alerta…" : "Confirmar e criar alerta"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={closeAlertPreview}
                    aria-disabled={savingAlert}
                  >
                    Voltar
                  </button>
                </div>
              </div>
            ) : null}

            <div aria-live="polite">
              {alertFlow.step === "error" ? (
                <div className="tv-alert-feedback is-err" data-testid="telegram-alert-error">
                  {alertFlow.message}
                </div>
              ) : null}
            </div>

            {alertFlow.step === "saved" ? (
              <div className="tv-alert-preview-done" data-testid="telegram-alert-created">
                <div className="tv-alert-feedback is-ok">
                  <h3 ref={savedHeadingRef} tabIndex={-1} className="tv-alert-preview-title">
                    Regra salva
                  </h3>
                  <p>{alertFlow.ruleName}</p>
                </div>

                <div
                  className={`tv-alert-preview-telegram${alertFlow.telegram.status === "failed" ? " is-failed" : ""}`}
                  aria-live="polite"
                  data-testid="telegram-link-status"
                >
                  <p className="tv-alert-preview-telegram-title">Telegram</p>
                  {alertFlow.telegram.status === "ready" ? (
                    <>
                      <p>
                        Falta vincular para receber os avisos: abra o link e toque em Iniciar na conversa com @
                        {alertFlow.telegram.botUsername}. Se você já vinculou este Telegram, não precisa repetir.
                      </p>
                      <a
                        ref={telegramLinkRef}
                        href={alertFlow.telegram.deepLinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary btn-sm"
                      >
                        Abrir no Telegram<span className="visually-hidden"> (abre em nova aba)</span>
                      </a>
                    </>
                  ) : (
                    <>
                      <p>
                        {alertFlow.telegram.status === "linking"
                          ? "Gerando o link do Telegram…"
                          : alertFlow.telegram.message}
                      </p>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={retryTelegramLink}
                        aria-disabled={alertFlow.telegram.status === "linking"}
                      >
                        Gerar link de novo
                      </button>
                    </>
                  )}
                </div>

                <p className="tv-alert-preview-note">
                  Para pausar ou excluir, envie{" "}
                  <code className="tv-code-pill" translate="no">
                    /alertas
                  </code>{" "}
                  ao bot.
                </p>
              </div>
            ) : null}
          </section>
        </div>
      </aside>
    </div>
  );
}
