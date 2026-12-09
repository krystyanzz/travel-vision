import type { Metadata } from "next";
import Link from "next/link";
import { TransferPromosSection } from "@/components/TransferPromosSection";

export const metadata: Metadata = {
  title: "Radar de bônus de transferência",
  description: "Consulte campanhas verificadas e compare as faixas históricas de bônus por banco e programa de milhas.",
  alternates: { canonical: "/promocoes" },
};

export default async function PromocoesPage({ searchParams }: {
  searchParams: Promise<{ bank?: string | string[] }>;
}) {
  const { bank } = await searchParams;
  return (
    <div className="page">
      <div className="container">
        <header className="page-bar">
          <h1>Radar de bônus de transferência</h1>
          <Link href="/radar" className="btn btn-secondary" style={{ minHeight: 44 }}>Outras promoções de milhas →</Link>
        </header>
        <TransferPromosSection bank={typeof bank === "string" ? bank : undefined} />
      </div>
    </div>
  );
}
