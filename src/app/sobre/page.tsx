import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Sobre e metodologia",
  description:
    "Como o Travel Vision calcula o custo do milheiro (CPM), converte taxas pela PTAX oficial e classifica a confiabilidade de cada oferta em dinheiro ou milhas.",
  alternates: { canonical: "/sobre" },
};

export default function SobrePage() {
  return (
    <div className="page">
      <div className="container prose">
        <span className="eyebrow">Metodologia &amp; Transparência</span>
        <h1>Como o Travel Vision funciona</h1>
        <p className="muted">
          O Travel Vision é um radar independente feito para o viajante brasileiro decidir, com matemática clara, quando
          compensa pagar em dinheiro ou emitir com milhas.
        </p>

        <h2>1. Como calculamos o valor do milheiro (CPM)</h2>
        <p>
          Sempre que existe uma tarifa comparável na <strong>mesma cabine</strong> e com taxas conhecidas, calculamos o
          valor efetivo obtido por cada 1.000 milhas:
        </p>
        <p>
          <code>CPM = (Preço em dinheiro − Taxas de embarque em R$) ÷ (Milhas ÷ 1.000)</code>
        </p>
        <ul>
          <li>
            <strong>Câmbio oficial (PTAX):</strong> taxas cotadas em moeda estrangeira são convertidas usando o boletim
            PTAX oficial do Banco Central do Brasil, sempre com data de cotação registrada.
          </li>
          <li>
            <strong>Seu milheiro manda:</strong> usamos referências de mercado por programa (Smiles, LATAM Pass, Azul,
            TAP, Avios, Aeroplan, Flying Blue, AAdvantage), mas você pode informar seu próprio custo de aquisição na{" "}
            <Link href="/carteira">Carteira</Link> ou no <Link href="/simulador">Simulador</Link>.
          </li>
          <li>
            <strong>Sem misturar cabines:</strong> nunca deduzimos taxas ou preços de Executiva para avaliar um voo em
            Econômica (nem o inverso).
          </li>
        </ul>

        <h2>2. Modelo de 5 níveis de evidência em milhas</h2>
        <p>
          Nem toda informação de milhas tem o mesmo grau de certeza. Nossa API (<code>/api/v2/awards/*</code>) separa
          explicitamente cinco níveis, para que uma estimativa nunca seja apresentada como assento confirmado:
        </p>
        <ul>
          <li>
            <strong>Resgate confirmado (<code>confirmed</code>):</strong> cotação fresca em fonte autorizada com
            horário de coleta.
          </li>
          <li>
            <strong>Cache licenciado (<code>cached</code>):</strong> observação recente de fonte autorizada dentro da
            janela de validade contratual.
          </li>
          <li>
            <strong>Indício de inventário parceiro (<code>inventory_signal</code>):</strong> sinal de classe de reserva
            observado em canal licenciado.
          </li>
          <li>
            <strong>Relato da comunidade (<code>community_report</code>):</strong> avistamentos voluntários enviados por
            viajantes, com decaimento por tempo e selo de corroboração quando confirmados por múltiplos relatos
            independentes.
          </li>
          <li>
            <strong>Faixa estimada por tabela oficial (<code>chart_estimate</code>):</strong> cálculo determinístico por
            distância ou zona para programas com tabela publicada (Avios, Aeroplan, TAP, AAdvantage). Sempre exibido
            como <em>sem assento garantido</em>. Programas brasileiros com tarifação 100% dinâmica (Smiles, LATAM Pass e
            Azul) não recebem estimativa pontual inventada.
          </li>
        </ul>

        <h2>3. O que nunca fazemos</h2>
        <ul>
          <li>Nunca pedimos senha, CPF, token ou acesso às suas contas de banco ou programas de fidelidade.</li>
          <li>Não fazemos scraping autenticado nem contorno de sistemas anti-bot ou CAPTCHA.</li>
          <li>Não vendemos passagens nem intermediamos compra e venda de milhas de terceiros.</li>
        </ul>

        <h2>4. Como o projeto se sustenta</h2>
        <p>
          O uso do site é gratuito. Alguns links de redirecionamento para passagens podem conter código de afiliado —
          caso você conclua uma compra no parceiro, podemos receber uma comissão sem qualquer acréscimo no valor da sua
          passagem.
        </p>

        <h2>5. Documentos relacionados</h2>
        <ul>
          <li>
            <Link href="/privacidade">Política de Privacidade e LGPD</Link>
          </li>
          <li>
            <Link href="/termos">Termos de Uso</Link>
          </li>
          <li>
            <Link href="/promocoes">Radar de bônus de transferência</Link>
          </li>
        </ul>
      </div>
    </div>
  );
}
