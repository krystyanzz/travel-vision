import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Termos de Uso",
  description:
    "Condições de uso do Travel Vision, natureza informativa das comparações de voos e milhas, regras dos relatos comunitários e alertas no Telegram.",
  alternates: { canonical: "/termos" },
};

export default function TermosPage() {
  return (
    <div className="page">
      <div className="container prose">
        <span className="eyebrow">Termos de Uso</span>
        <h1>Termos de Uso do Travel Vision</h1>
        <p className="muted">Última atualização: dezembro de 2026.</p>

        <h2>1. Natureza do serviço</h2>
        <p>
          O <strong>Travel Vision</strong> é uma plataforma informativa de busca, monitoramento e comparação matemática
          entre tarifas aéreas em dinheiro e resgates em milhas. <strong>Não somos agência de viagens (OTA), companhia
          aérea nem intermediadores de compra ou venda de milhas.</strong> Toda compra ou emissão ocorre exclusivamente
          nos canais oficiais da companhia aérea, programa de fidelidade ou parceiro escolhido por você.
        </p>

        <h2>2. Preços, disponibilidade e transferências</h2>
        <ul>
          <li>
            Tarifas aéreas e assentos em milhas mudam em segundos e dependem da disponibilidade no momento exato da
            emissão. Nenhum valor exibido no site, API ou bot do Telegram constitui reserva ou garantia de assento.
          </li>
          <li>
            Antes de transferir pontos de bancos (como Livelo, Esfera, C6 Átomos ou Itaú) para programas aéreos,
            confirme sempre a disponibilidade real do voo, a paridade vigente, o lote mínimo e o regulamento oficial de
            eventuais campanhas bonificadas diretamente no aplicativo do seu banco.
          </li>
          <li>
            Parcerias entre bancos e companhias aéreas podem ser alteradas ou encerradas sem aviso prévio pelos
            respectivos emissores.
          </li>
        </ul>

        <h2>3. Relatos voluntários da comunidade (&ldquo;Vi esse resgate&rdquo;)</h2>
        <p>
          Ao enviar um relato voluntário de resgate pelo site, API ou bot do Telegram, você declara que a informação
          reflete uma pesquisa real feita por você e concorda em não enviar dados pessoais, localizadores (PNR), CPF,
          credenciais, links ou conteúdo abusivo. Você pode remover imediatamente qualquer relato enviado usando o
          recibo único gerado no envio ou a rota de exclusão correspondente.
        </p>

        <h2>4. Alertas pelo Telegram e privacidade</h2>
        <p>
          O vínculo com o bot oficial do Travel Vision no Telegram é opcional e depende do seu aceite explícito no
          comando <code>/start</code>. Você pode revogar o consentimento e apagar vínculo, alertas e histórico a qualquer
          momento enviando <code>/esquecer</code>. Detalhes completos constam em nossa{" "}
          <Link href="/privacidade">Política de Privacidade e LGPD</Link>.
        </p>

        <h2>5. Uso aceitável</h2>
        <p>
          É proibido abusar dos limites de taxa das APIs públicas, tentar engenharia reversa de segredos ou usar a
          plataforma para fins ilícitos. Reservamo-nos o direito de limitar ou bloquear acessos abusivos para proteger a
          estabilidade do serviço.
        </p>

        <h2>6. Limitação de responsabilidade</h2>
        <p>
          O Travel Vision emprega boas práticas de cálculo e fontes licenciadas, mas não se responsabiliza por variações
          tarifárias, alterações de voos, regras de bagagem, cancelamentos ou decisões de transferência de pontos tomadas
          pelo usuário.
        </p>
      </div>
    </div>
  );
}
