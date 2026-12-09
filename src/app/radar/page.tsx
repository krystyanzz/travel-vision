import type { Metadata } from "next";
import Link from "next/link";
import { shortDate } from "@/components/format";
import { TransferPromosSection } from "@/components/TransferPromosSection";
import { PROGRAMS, programName } from "@/core/miles/programs";
import { activePromotions, CURATED_PROMOTIONS, PROMOTION_TYPE_LABEL } from "@/core/promotions";

export const metadata: Metadata = {
  title: "Radar de promoções de milhas",
  description: "Bônus de transferência, compras bonificadas e compra de pontos dos programas de fidelidade, sempre com o link da fonte oficial.",
  alternates: { canonical: "/radar" },
};

export const revalidate = 3600;

const OFFICIAL_PROMO_LINKS: { id: string; label: string; url: string; note: string }[] = [
  { id: "smiles", label: "Smiles", url: "https://www.smiles.com.br/promocoes", note: "Promoções de transferência e compra de milhas GOL" },
  { id: "latam_pass", label: "LATAM Pass", url: "https://latampass.latam.com/pt_br/promocoes", note: "Campanhas oficiais de transferência bonificada" },
  { id: "azul_fidelidade", label: "Azul Fidelidade", url: "https://www.voeazul.com.br/br/pt/programa-fidelidade/promocoes", note: "Bônus de transferência de pontos e clube" },
  { id: "livelo", label: "Livelo", url: "https://www.livelo.com.br/ganhe-pontos/promocoes", note: "Transferências bonificadas para programas aéreos" },
  { id: "esfera", label: "Esfera", url: "https://www.esfera.com.vc/promocoes", note: "Campanhas oficiais Santander Esfera" },
];

export default function RadarPage() {
  const active = activePromotions(CURATED_PROMOTIONS);
  return (
    <div className="page">
      <div className="container">
        <div className="page-bar">
          <div className="page-bar-left">
            <h1>Radar de promoções</h1>
            <p className="page-bar-sub">Só promoções reais, cada uma com o link da fonte oficial.</p>
          </div>
          <Link href="/promocoes" className="btn btn-secondary" style={{ minHeight: 44 }}>
            Bônus de transferência →
          </Link>
        </div>

        {active.length > 0 ? (
          <div className="grid grid-3" style={{ marginBottom: "var(--space-6)" }}>
            {active.map((p) => (
              <article key={p.id} className="card">
                <span className="badge">{PROMOTION_TYPE_LABEL[p.type]}</span>
                <h2 style={{ marginTop: "var(--space-3)", fontSize: "1.08rem" }}>{p.title}</h2>
                <p className="muted" style={{ fontSize: "0.84rem" }}>
                  {p.fromProgramId ? `${programName(p.fromProgramId)} → ` : ""}
                  {programName(p.toProgramId)} · até {shortDate(p.endsAt)}
                </p>
                <p className="muted" style={{ fontSize: "0.84rem", marginBottom: "var(--space-3)" }}>
                  {p.conditions}
                </p>
                <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                  Ver regulamento oficial →
                </a>
              </article>
            ))}
          </div>
        ) : (
          <div className="card" style={{ marginBottom: "var(--space-4)" }}>
            <h2 style={{ marginBottom: 6, fontSize: "1.08rem" }}>Nenhuma promoção vigente no momento</h2>
            <p className="muted" style={{ margin: 0 }}>
              Quando um programa anunciar bônus de transferência ou compra bonificada, ela aparece aqui com a fonte. Enquanto
              isso, veja as campanhas direto nas páginas oficiais:
            </p>
          </div>
        )}

        <div className="grid grid-3">
          {OFFICIAL_PROMO_LINKS.map((item) => {
            const program = PROGRAMS.find((p) => p.id === item.id);
            return (
              <article key={item.id} className="card">
                <span className="badge">{program?.kind === "banco" ? "Programa de banco" : "Programa aéreo"}</span>
                <h2 style={{ marginTop: "var(--space-3)", fontSize: "1.08rem" }}>{item.label}</h2>
                <p className="muted" style={{ fontSize: "0.84rem", marginBottom: "var(--space-3)" }}>
                  {item.note}
                </p>
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                  Abrir página oficial →
                </a>
              </article>
            );
          })}
        </div>
        <div style={{ marginTop: "var(--space-6)" }}>
          <TransferPromosSection />
        </div>
      </div>
    </div>
  );
}
