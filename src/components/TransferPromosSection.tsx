import Link from "next/link";
import { listTransferPromos } from "@/core/awards/promos";
import { int } from "./format";

const portals = [
  { id: "livelo", label: "Livelo", url: "https://www.livelo.com.br/ofertas" },
  { id: "esfera", label: "Esfera", url: "https://www.esfera.com.vc/transfira-pontos-esfera" },
  { id: "c6_atomos", label: "C6 Átomos", url: "https://www.c6bank.com.br/programa-de-pontos-atomos/" },
  { id: "itau", label: "Itaú", url: "https://www.itau.com.br/pontos-e-cashback" },
];
const touchLink = { display: "inline-flex", alignItems: "center", minHeight: 44, fontSize: "0.875rem" };
const deadline = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
});

export function TransferPromosSection({ bank }: { bank?: string }) {
  const selectedBank = portals.find(portal => portal.id === bank)?.id;
  const { activePromos, historicalBenchmarks } = listTransferPromos();
  const benchmarks = historicalBenchmarks.filter(item => !selectedBank || selectedBank === item.bankId);
  return (
    <div className="stack">
      <section className="card" aria-labelledby="campanhas">
        <h2 id="campanhas">Campanhas ativas verificadas</h2>
        {activePromos.length === 0 ? (
          <p>Nenhuma transferência bonificada verificada foi registrada no radar no momento.</p>
        ) : activePromos.map(promo => (
          <article key={promo.id}>
            <h3>{promo.bankName} → {promo.programName}</h3>
            <p>Bônus de {int(promo.bonusPct)}%
              {promo.clubBonusPct !== undefined && <> · Para membros do clube: {int(promo.clubBonusPct)}%</>}
              {promo.minPoints !== undefined && <> · Mínimo de {int(promo.minPoints)} pontos</>}
            </p>
            <p>Até <time dateTime={promo.endsAt}>{deadline.format(new Date(promo.endsAt))}</time> (Brasília).</p>
            {promo.note && <p>{promo.note}</p>}
            <a style={touchLink} href={promo.sourceUrl}>Ver regulamento oficial →</a>
          </article>
        ))}
        <p className="muted">Confira as condições de transferência no portal do seu banco.</p>
        <div className="row-actions">
          {portals.map(portal => (
            <a key={portal.id} className="btn btn-secondary" style={touchLink} href={portal.url}>{portal.label} ↗</a>
          ))}
        </div>
      </section>

      <section className="stack" id="historico" aria-labelledby="referencias" style={{ scrollMarginTop: "calc(var(--header-h) + 16px)" }}>
        <div>
          <h2 id="referencias">Histórico de bônus por banco</h2>
          <p className="muted">Cada faixa é uma referência histórica, não uma campanha ativa. A paridade indica quantos pontos do banco rendem uma milha antes do bônus.</p>
          <nav className="chip-row" aria-label="Filtrar referências históricas por banco">
            {[{ id: undefined, label: "Todos" }, ...portals].map(filter => (
              <Link
                key={filter.id ?? "all"}
                href={filter.id ? `/promocoes?bank=${filter.id}#historico` : "/promocoes#historico"}
                className={selectedBank === filter.id ? "chip is-on" : "chip"}
                aria-current={selectedBank === filter.id ? "page" : undefined}
                style={touchLink}
              >{filter.label}</Link>
            ))}
          </nav>
        </div>
        <div className="grid grid-3">
          {benchmarks.map(item => (
            <article className="card" key={item.bankId + "-" + item.programId}>
              <h3>{item.bankName} → {item.programName}</h3>
              <p><strong className="stat">{item.minBonusPct}% a {item.maxBonusPct}%</strong><br />de bônus em campanhas passadas</p>
              <p className="muted">Paridade padrão <strong>{item.baseRatioLabel}</strong></p>
              {item.note && <p className="muted">{item.note}</p>}
              {item.historicalSourceUrl && <a href={item.historicalSourceUrl} style={touchLink}>Regulamento da campanha encerrada →</a>}
            </article>
          ))}
          {benchmarks.length === 0 && <p>Ainda não há referência histórica cadastrada para este banco.</p>}
        </div>
        <div>
          <h3>Esperar ou transferir?</h3>
          <p>Sem uma viagem definida, vale esperar e manter os pontos no banco enquanto estiverem válidos.
            Se já encontrou o resgate, compare o custo por milheiro e confira se o bônus chega a tempo da emissão.</p>
          <Link className="btn btn-primary" href="/simulador" style={touchLink}>Simular no calculador →</Link>
        </div>
      </section>
    </div>
  );
}
