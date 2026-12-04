import Link from "next/link";
import { HomeMotion } from "@/components/HomeMotion";
import { HeroAircraft } from "@/components/HeroAircraft";
import { HomeBreakEvenShowcase } from "@/components/HomeBreakEvenShowcase";
import { HomeSearchSwitcher } from "@/components/HomeSearchSwitcher";
import { MobileHomeShortcuts } from "@/components/MobileHomeShortcuts";
import { TelegramIcon } from "@/components/TelegramIcon";
import { TodayDeals } from "@/components/TodayDeals";
import { metroOriginsFrom } from "@/components/exploreState";
import { METRO_AREAS } from "@/core/airportsDb";
import { CURATED_PROMOTIONS } from "@/core/promotions";

// Montado no servidor: o navegador recebe só "SAO → GRU" etc., não a base de aeroportos.
const METRO_ORIGINS = metroOriginsFrom(METRO_AREAS);

const PROMOTIONS_CARD = {
  tag: "Promoções",
  title: "Radar de bônus",
  text: "Bônus de transferência, compras bonificadas e compra de pontos, sempre com a fonte oficial.",
  href: "/radar",
  cta: "Ver radar de bônus →",
};

const EXPLORE_CARD = {
  tag: "Ofertas",
  title: "Explorar destinos no mapa",
  text: "Veja os destinos com preço real no mapa e filtre por origem, cabine e programa de milhas.",
  href: "/explorar",
  cta: "Explorar no mapa →",
};

const FEATURES = [
  {
    tag: "Dinheiro",
    title: "Busca com calendário de preços",
    text: "Compare o mês inteiro, veja se o preço está baixo, normal ou alto e siga para a compra no parceiro.",
    href: "/busca",
    cta: "Ver calendário de preços →",
  },
  {
    tag: "Milhas",
    title: "Carteira e o que dá para emitir",
    text: "Informe seus saldos e validades. Nós cruzamos com a disponibilidade e os caminhos de transferência.",
    href: "/carteira",
    cta: "Cadastrar meus pontos →",
  },
  {
    tag: "Custo",
    title: "Simulador do milheiro",
    text: "Transferências com bônus, compra de pontos e milhas x dinheiro: saiba quanto vale cada resgate.",
    href: "/simulador",
    cta: "Calcular meu milheiro →",
  },
  // sem campanha oficial cadastrada, o espaço vai para algo que já entrega valor
  CURATED_PROMOTIONS.length > 0 ? PROMOTIONS_CARD : EXPLORE_CARD,
];

const HUBS = [
  { code: "GRU", name: "São Paulo · Guarulhos" },
  { code: "GIG", name: "Rio de Janeiro · Galeão" },
  { code: "BSB", name: "Brasília" },
  { code: "CNF", name: "Belo Horizonte · Confins" },
];

export default function Home() {
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <HeroAircraft />
        <HomeMotion />
        <div className="container hero-inner">
          <div className="hero-copy">
            <p className="hero-kicker">
              <span className="hero-kicker-dot" aria-hidden="true" />
              Radar em tempo real · Milhas e tarifas
            </p>
            <h1 id="hero-title">
              Milhas e dinheiro, <span className="accent-text">no mesmo radar.</span>
            </h1>
            <p className="lead">Compare preços reais e descubra quando vale usar milhas ou dinheiro.</p>
            <HomeSearchSwitcher />
          </div>
        </div>
      </section>

      <TodayDeals metroOrigins={METRO_ORIGINS} />

      <MobileHomeShortcuts />

      <HomeBreakEvenShowcase />

      <section className="section m-hide-section">
        <div className="container">
          <h2>Decida com números reais</h2>
          <div className="grid grid-2 features">
            {FEATURES.map((f) => (
              <Link key={f.href} href={f.href} className="card feature">
                <h3>{f.title}</h3>
                <p className="muted">{f.text}</p>
                <span className="feature-cta" aria-hidden="true">
                  {f.cta}
                </span>
              </Link>
            ))}
            <Link href="/explorar?telegram=1" className="card feature feature-wide feature-telegram">
              <h3 className="feature-title-with-icon">
                <TelegramIcon size={18} />
                Alertas no Telegram
              </h3>
              <p className="muted">
                Peça em português, como “GRU pra Europa em executiva até 90k milhas”, e receba na hora quando surgir resgate ou
                tarifa no seu teto, com o custo do milheiro já calculado.
              </p>
              <span className="feature-cta" aria-hidden="true">
                Conectar o bot →
              </span>
            </Link>
          </div>
        </div>
      </section>

      <section className="section m-hide-section">
        <div className="container hubs">
          <div>
            <h2>Fora dos grandes hubs?</h2>
            <p className="muted">
              Sugerimos o melhor hub de conexão para cada destino e somamos o trecho doméstico na comparação, em
              dinheiro ou em milhas.
            </p>
          </div>
          <ul className="hub-list">
            {HUBS.map((h) => (
              <li key={h.code}>
                <Link href={`/explorar?de=${h.code}#mapa`} className="hub-link">
                  <span className="hub-code">{h.code}</span>
                  <span className="muted">{h.name}</span>
                  <span className="hub-cta">Ver destinos diretos →</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section m-hide-section">
        <div className="container">
          <div className="card trust">
            <div>
              <h2>Dados de fontes autorizadas</h2>
              <p className="muted">
                Usamos apenas APIs oficiais, contratos e programas de afiliados. Não pedimos senha de programa de
                fidelidade, banco ou cartão: sua carteira é preenchida por você.
              </p>
            </div>
            <Link href="/privacidade" className="btn btn-ghost">
              Como tratamos seus dados
            </Link>
          </div>
        </div>
      </section>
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
