import type { Metadata } from "next";
import { Suspense } from "react";
import { SearchClient } from "./SearchClient";

export const metadata: Metadata = { title: "Buscar voos" };

export default function SearchPage() {
  return (
    <div className="page">
      <div className="container">
        <div className="page-bar">
          <div className="page-bar-left">
            <h1>Buscar voos</h1>
            <p className="page-bar-sub">Passagens em dinheiro e milhas com fonte e horário de cada preço.</p>
          </div>
        </div>
        <Suspense>
          <SearchClient />
        </Suspense>
      </div>
    </div>
  );
}
