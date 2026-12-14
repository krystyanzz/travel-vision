"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { awardSearchResponseSchema, type AwardOfferV2, type AwardSearchResponse, type Cabin } from "@/core/contracts";
import { brl, int } from "./format";
import { useMedia } from "./ui/Sheet";
import { useWallet } from "./useWallet";
import { computeWalletCoverageForOffer } from "./walletCoverage";

const FEATURED_CORRIDORS = [
  { origin: "GRU", destination: "LIS", label: "GRU → LIS", city: "Lisboa" },
  { origin: "GRU", destination: "MAD", label: "GRU → MAD", city: "Madri" },
  { origin: "GRU", destination: "MIA", label: "GRU → MIA", city: "Miami" },
] as const;

const CABIN_OPTIONS: Array<{ id: Extract<Cabin, "economy" | "business">; label: string }> = [
  { id: "economy", label: "Econômica" },
  { id: "business", label: "Executiva" },
];

function evidenceTag(offer: AwardOfferV2): { text: string; tone: "live" | "community" | "chart" } {
  if (offer.evidence.level === "confirmed" || offer.evidence.level === "cached") {
    return { text: "Fonte licenciada", tone: "live" };
  }
  if (offer.evidence.level === "community_report") {
    return {
      text: offer.evidence.corroborated
        ? `Comunidade · ${offer.evidence.reportCount} relatos`
        : "Relato da comunidade",
      tone: "community",
    };
  }
  return { text: "Faixa de referência", tone: "chart" };
}

function milesDisplay(offer: AwardOfferV2): string {
  if (offer.milesRange && offer.milesRange.max > offer.milesRange.min) {
    return `${int(offer.milesRange.min)}–${int(offer.milesRange.max)} mi`;
  }
  return `${int(offer.miles)} mi`;
}

function formatCoverageHint(
  coverage: ReturnType<typeof computeWalletCoverageForOffer>,
): string | null {
  if (!coverage) return null;
  const unit = coverage.isTransfer ? "pts" : "milhas";
  if (coverage.missing === 0) {
    return `Seu saldo cobre 100% · ${coverage.sourceName} (${int(coverage.balance)} ${unit})`;
  }
  return `${coverage.sourceName} (${int(coverage.balance)} ${unit}) · faltam ${int(coverage.missing)} ${unit}`;
}

/**
 * Painel editorial limpo de milhas na Home Desktop, alimentado diretamente pela
 * Travel Vision Award API v2 (`/api/v2/awards/search`) e cruzado com a carteira local.
 */
export function HomeBreakEvenShowcase() {
  const isDesktop = useMedia("(min-width: 769px)");
  const { entries: walletEntries } = useWallet();
  const [corridorIdx, setCorridorIdx] = useState(0);
  const [cabin, setCabin] = useState<Extract<Cabin, "economy" | "business">>("economy");
  const [data, setData] = useState<AwardSearchResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const corridor = FEATURED_CORRIDORS[corridorIdx];

  useEffect(() => {
    if (!isDesktop) return;
    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      origin: corridor.origin,
      destination: corridor.destination,
      cabin,
    });
    fetch(`/api/v2/awards/search?${params.toString()}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (controller.signal.aborted) return;
        const parsed = awardSearchResponseSchema.safeParse(json);
        setData(parsed.success ? parsed.data : null);
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [isDesktop, corridor.origin, corridor.destination, cabin]);

  const topItems = (data?.items ?? []).slice(0, 4);

  return (
    <section className="section home-breakeven-section" aria-labelledby="home-awards-title">
      <div className="container home-awards-grid">
        <div className="home-awards-copy">
          <span className="eyebrow">Radar de milhas</span>
          <h2 id="home-awards-title">Milhas e dinheiro, lado a lado</h2>
          <p className="muted">
            Consulte faixas de tabelas oficiais e relatos da comunidade para cada corredor — e veja na hora quanto os
            pontos da sua carteira já cobrem antes de transferir.
          </p>

          <div className="home-awards-controls">
            <div className="home-awards-pills" role="group" aria-label="Corredores em destaque">
              {FEATURED_CORRIDORS.map((item, idx) => (
                <button
                  key={item.label}
                  type="button"
                  className={`home-awards-pill${corridorIdx === idx ? " is-active" : ""}`}
                  onClick={() => setCorridorIdx(idx)}
                  aria-pressed={corridorIdx === idx}
                >
                  <span className="mono" translate="no">{item.label}</span>
                </button>
              ))}
            </div>

            <div className="home-awards-pills" role="group" aria-label="Cabine">
              {CABIN_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`home-awards-pill${cabin === opt.id ? " is-active" : ""}`}
                  onClick={() => setCabin(opt.id)}
                  aria-pressed={cabin === opt.id}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="home-breakeven-actions">
            <Link href={`/explorar?origins=${corridor.origin}&destinations=${corridor.destination}`} className="btn btn-primary">
              Comparar no Explorar →
            </Link>
            <Link href="/promocoes" className="btn btn-ghost">
              Radar de bônus
            </Link>
          </div>
        </div>

        <div className="card home-awards-board" aria-busy={loading}>
          <div className="home-awards-board-head">
            <div>
              <div className="home-awards-board-route mono" translate="no">
                <strong>{corridor.origin}</strong>
                <span aria-hidden="true">✈</span>
                <strong>{corridor.destination}</strong>
              </div>
              <p className="home-awards-board-sub muted">
                São Paulo → {corridor.city} · {cabin === "business" ? "Executiva" : "Econômica"}
                {data?.query.distanceMiles ? ` · ${int(data.query.distanceMiles)} mi` : ""}
              </p>
            </div>
            {data?.coverage.cashBaselineBrl ? (
              <div className="home-awards-cash-ref">
                <span className="muted">Dinheiro a partir de</span>
                <strong className="mono">{brl(data.coverage.cashBaselineBrl)}</strong>
              </div>
            ) : null}
          </div>

          <ul className="home-awards-list">
            {loading && topItems.length === 0 ? (
              Array.from({ length: 3 }, (_, i) => (
                <li key={i} className="home-awards-row is-skeleton" aria-hidden="true">
                  <span className="today-deals-bone today-deals-bone-md" />
                  <span className="today-deals-bone today-deals-bone-sm" />
                </li>
              ))
            ) : (
              topItems.map((offer) => {
                const tag = evidenceTag(offer);
                const coverageHint =
                  walletEntries.length > 0
                    ? formatCoverageHint(computeWalletCoverageForOffer(offer, walletEntries, new Date()))
                    : null;
                return (
                  <li key={offer.id} className="home-awards-row">
                    <div className="home-awards-row-info">
                      <div className="home-awards-row-title">
                        <strong>{offer.programName}</strong>
                        <span className={`home-awards-tag is-${tag.tone}`}>{tag.text}</span>
                      </div>
                      {coverageHint ? (
                        <span className="home-awards-wallet">{coverageHint}</span>
                      ) : offer.transferPaths[0] ? (
                        <span className="home-awards-bank muted">
                          Via {offer.transferPaths.map((p) => p.bankName).slice(0, 2).join(" ou ")}
                        </span>
                      ) : null}
                    </div>
                    <div className="home-awards-row-miles mono">
                      <strong>{milesDisplay(offer)}</strong>
                      <small className="muted">
                        {offer.taxesBrl != null ? `+ ${brl(offer.taxesBrl)}` : "só ida"}
                      </small>
                    </div>
                  </li>
                );
              })
            )}
          </ul>

          <p className="home-awards-footnote muted">
            Faixas de tabela e relatos da comunidade não garantem assento. Confirme no programa antes de transferir.
          </p>
        </div>
      </div>
    </section>
  );
}
