import type { Metadata } from "next";
import { WalletClient } from "./WalletClient";

export const metadata: Metadata = { title: "Minha carteira" };

export default function WalletPage() {
  return (
    <div className="page">
      <div className="container">
        <div className="page-bar">
          <div className="page-bar-left">
            <h1>Minha carteira</h1>
            <p className="page-bar-sub">Saldos e validades armazenados apenas neste navegador.</p>
          </div>
        </div>
        <WalletClient />
      </div>
    </div>
  );
}
