import type { Metadata } from "next";
import { Suspense } from "react";
import { FeriasClient } from "./FeriasClient";

export const metadata: Metadata = {
  title: "Férias flexíveis",
  description: "Informe o período e quantos dias quer viajar e veja, mês a mês, a janela de ida e volta mais barata entre os preços encontrados.",
};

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
