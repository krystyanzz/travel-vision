import type { Metadata } from "next";
import { SimulatorClient } from "./SimulatorClient";

export const metadata: Metadata = { title: "Simulador de milhas" };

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
        <SimulatorClient />
      </div>
    </div>
  );
}
