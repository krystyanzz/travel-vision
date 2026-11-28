import type { Metadata } from "next";
import { Suspense } from "react";
import { SimulatorClient, SimulatorFromUrl } from "./SimulatorClient";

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

export default function SimulatorPage() {
  return (
    <div className="page">
      <div className="container">
        <div className="page-bar">
          <div className="page-bar-left">
            <h1>Simulador de milhas</h1>
            <p className="page-bar-sub">Calcule transferências com bônus, compra de pontos e milhas vs. dinheiro.</p>
          </div>
        </div>
        {/* O cenário de uma referência (?programa=&milhas=&taxas=) chega pela URL; a página continua
            estática e, até ler a URL no navegador, mostra o simulador com o exemplo padrão. */}
        <Suspense fallback={<SimulatorClient />}>
          <SimulatorFromUrl />
        </Suspense>
      </div>
    </div>
  );
}
