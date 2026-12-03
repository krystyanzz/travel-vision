import type { Metadata } from "next";
import { Suspense } from "react";
import { SimulatorFromUrl } from "./SimulatorClient";

export const metadata: Metadata = {
  title: "Simulador de milhas",
  description:
    "Calcule o custo do seu milheiro em transferências com bônus e compras de pontos e veja se vale mais emitir com milhas ou pagar em dinheiro.",
  alternates: { canonical: "/simulador" },
};

/**
 * Enquanto a URL não é lida no navegador, um esqueleto neutro: nada de exemplo padrão com veredito
 * que logo some (troca de tela, salto de layout e campos digitados perdidos).
 */
function SimulatorSkeleton() {
  return (
    <div className="stack" aria-busy="true">
      <section className="card" style={{ minHeight: "48rem" }}>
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
