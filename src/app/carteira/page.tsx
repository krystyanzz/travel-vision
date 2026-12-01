import type { Metadata } from "next";
import { WalletClient } from "./WalletClient";

export const metadata: Metadata = {
  title: "Minha carteira de milhas e pontos",
  description: "Anote saldos e validades dos seus programas e veja quantas milhas dá para reunir em cada companhia. Os dados ficam só neste navegador.",
};

export default function WalletPage() {
  return (
    <div className="page wallet-page">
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
