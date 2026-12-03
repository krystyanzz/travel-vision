import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page">
      <div className="container">
        <div className="card empty-state" style={{ maxWidth: 560, margin: "var(--space-6) auto", textAlign: "center" }}>
          <h1 style={{ fontSize: "1.6rem", marginBottom: "var(--space-2)" }}>Página não encontrada</h1>
          <p className="muted" style={{ marginBottom: "var(--space-4)" }}>
            O endereço que você tentou abrir não existe ou foi movido. Escolha por onde quer continuar:
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)", justifyContent: "center" }}>
            <Link href="/" className="btn btn-primary">
              Ir para o início
            </Link>
            <Link href="/busca" className="btn btn-secondary">
              Buscar voos
            </Link>
            <Link href="/explorar" className="btn btn-secondary">
              Explorar destinos
            </Link>
            <Link href="/ferias" className="btn btn-ghost">
              Férias flexíveis
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
