import Link from "next/link";
import { HeroBackgroundPaths } from "@/components/HeroBackgroundPaths";
import { HomeBreakEvenShowcase } from "@/components/HomeBreakEvenShowcase";
import { homeCopy } from "@/components/homeCopy";
import { HomeSearchSwitcher } from "@/components/HomeSearchSwitcher";
import { MobileHomeShowcase } from "@/components/MobileHomeShowcase";
import { TodayDeals } from "@/components/TodayDeals";
import { metroOriginsFrom } from "@/components/exploreState";
import { METRO_AREAS } from "@/core/airportsDb";
import { createProviders, describeProviderCapabilities, providerMode } from "@/core/providers/registry";

function resolveHomeAwardLive(): boolean {
  try {
    const mode = providerMode(process.env);
    return describeProviderCapabilities(createProviders(process.env), mode).awardLive;
  } catch {
    return false;
  }
}

// Montado no servidor: o navegador recebe só "SAO → GRU" etc., não a base de aeroportos.
const METRO_ORIGINS = metroOriginsFrom(METRO_AREAS);

const DESKTOP_TOOLS = [
  {
    id: "simulador",
    title: "Simulador do milheiro",
    text: "Bônus de transferência, compra de pontos e milhas vs. dinheiro.",
    href: "/simulador",
  },
  {
    id: "carteira",
    title: "Minha carteira",
    text: "Seus saldos e quanto dá para reunir em cada companhia.",
    href: "/carteira",
  },
  {
    id: "ferias",
    title: "Férias flexíveis",
    text: "Melhor janela de viagem por mês e duração.",
    href: "/ferias",
  },
  {
    id: "radar",
    title: "Radar de bônus",
    text: "Campanhas verificadas e histórico de bônus por banco.",
    href: "/promocoes",
  },
] as const;

function ToolIcon({ id }: { id: (typeof DESKTOP_TOOLS)[number]["id"] }) {
  switch (id) {
    case "simulador":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="3" width="16" height="18" rx="3" stroke="currentColor" strokeWidth="1.8" />
          <path d="M8 7.5h8M8 12h3M13 12h3M8 16h3M13 16h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "carteira":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="6" width="18" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
          <path d="M16 12.5h5M3 9.5h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "ferias":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="5.5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
          <path d="M8 3.25v3.5M16 3.25v3.5M3.5 10.25h17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "radar":
      return (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3v3M12 18v3M3 12h3M18 12h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      );
  }
}

export default function Home() {
  const awardLive = resolveHomeAwardLive();
  const copy = homeCopy(awardLive);
  return (
    <>
      <MobileHomeShowcase awardLive={awardLive} metroOrigins={METRO_ORIGINS} />

      <div className="d-home-page">
      <section className="pd-hero" aria-labelledby="hero-title">
        <HeroBackgroundPaths />
        <div className="container pd-hero-inner">
          <div className="pd-hero-header">
            <span className="pd-hero-eyebrow">
              <span className="pd-hero-dot" aria-hidden="true" />
              <span>{awardLive ? "Dinheiro e milhas em tempo real" : "Preços reais e ponto de equilíbrio em milhas"}</span>
            </span>
            <h1 id="hero-title" className="pd-hero-title">
              Milhas e dinheiro, <span className="accent-text">no mesmo radar.</span>
            </h1>
            <p className="pd-hero-lead">{copy.desktopLead}</p>
          </div>

          <div className="pd-hero-search-shell pd-beam">
            <HomeSearchSwitcher />
          </div>

          <div className="pd-hero-meta" aria-label="Diferenciais do radar">
            <div className="pd-hero-stat">
              <span className="pd-hero-stat-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                </svg>
              </span>
              <div>
                <strong>Cálculo exato de CPM</strong>
                <span>Compare dinheiro vs. milhas com taxas reais e PTAX.</span>
              </div>
            </div>
            <div className="pd-hero-stat">
              <span className="pd-hero-stat-icon is-savings" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                  <path d="m9 11 3 3L22 4" />
                </svg>
              </span>
              <div>
                <strong>Fontes 100% transparentes</strong>
                <span>Distinção clara entre assento confirmado, relato e tabela.</span>
              </div>
            </div>
            <div className="pd-hero-stat">
              <span className="pd-hero-stat-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m22 2-7 20-4-9-9-4Z" />
                  <path d="M22 2 11 13" />
                </svg>
              </span>
              <div>
                <strong>Alertas no Telegram</strong>
                <span>Avise em português e receba alertas quando o preço cair.</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <TodayDeals metroOrigins={METRO_ORIGINS} />

      <HomeBreakEvenShowcase />

      {/* Faixa compacta de ferramentas (Desktop >= 769px) */}
      <section className="section d-home-tools" aria-labelledby="tools-heading">
        <div className="container">
          <div className="d-tools-head">
            <h2 id="tools-heading">Ferramentas de decisão</h2>
            <Link href="/explorar#mapa" className="d-tools-hub-link">
              Ver malha aérea e hubs →
            </Link>
          </div>
          <div className="d-tools-grid">
            {DESKTOP_TOOLS.map((tool) => (
              <Link key={tool.href} href={tool.href} className="d-tool-card">
                <span className="d-tool-icon">
                  <ToolIcon id={tool.id} />
                </span>
                <h3>{tool.title}</h3>
                <p className="muted">{tool.text}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>
      </div>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: "Travel Vision",
            url: "https://travel-vision.vercel.app",
            inLanguage: "pt-BR",
            description:
              "Compare preços reais de passagens e descubra quando vale usar milhas ou dinheiro. Feito para o viajante brasileiro que acumula pontos.",
          }),
        }}
      />
    </>
  );
}
