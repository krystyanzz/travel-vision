import type { Metadata } from "next";
import { Suspense } from "react";
import { SimulatorFromUrl } from "./SimulatorClient";

const TITLE = "Simulador de milhas";
const DESCRIPTION =
  "Calcule o custo do seu milheiro em transferências com bônus e compras de pontos e veja se vale mais emitir com milhas ou pagar em dinheiro.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: `${TITLE} · Travel Vision`,
    description: DESCRIPTION,
    locale: "pt_BR",
    type: "website",
    siteName: "Travel Vision",
  },
};

/**
 * Enquanto a URL não é lida no navegador, um esqueleto neutro: nada de exemplo padrão com veredito
 * que logo some (troca de tela, salto de layout e campos digitados perdidos).
 */
function SimulatorSkeleton() {
  return (
    <div className="stack" aria-busy="true">
      <section className="card" style={{ minHeight: "28rem" }}>
        <p className="muted" role="status">
          Carregando simulador…
        </p>
      </section>
    </div>
  );
}

export default function SimulatorPage() {
  return (
    <div className="page simulator-page">
      <div className="container">
        <div className="page-bar">
          <div className="page-bar-left">
            <h1>Simulador de milhas</h1>
            <p className="page-bar-sub">Calcule transferências com bônus, compra de pontos e milhas vs. dinheiro.</p>
          </div>
        </div>
        {/* O cenário de uma referência (?programa=&milhas=&taxas=&ref=&milheiro=) chega pela URL;
            a página continua estática (também na versão de demonstração sem servidor). */}
        <Suspense fallback={<SimulatorSkeleton />}>
          <SimulatorFromUrl />
        </Suspense>
      </div>
    </div>
  );
}
