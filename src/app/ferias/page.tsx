import type { Metadata } from "next";
import { Suspense } from "react";
import { FeriasClient } from "./FeriasClient";

export const metadata: Metadata = { title: "Férias flexíveis" };

export default function FeriasPage() {
  return (
    <div className="page">
      <div className="container">
        <div className="page-bar">
          <div className="page-bar-left">
            <h1>Férias flexíveis</h1>
            <p className="page-bar-sub">Encontre a melhor janela de viagem por mês e duração.</p>
          </div>
        </div>
        <Suspense>
          <FeriasClient />
        </Suspense>
      </div>
    </div>
  );
}
