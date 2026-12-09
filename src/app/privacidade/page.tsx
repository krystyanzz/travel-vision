import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacidade e LGPD",
  description:
    "Saiba quais dados o Travel Vision trata na busca, na carteira local e nos alertas do Telegram, e como exercer seus direitos previstos na LGPD.",
  alternates: { canonical: "/privacidade" },
};

export default function PrivacyPage() {
  return (
    <div className="page">
      <div className="container prose">
        <span className="eyebrow">LGPD</span>
        <h1>Privacidade e proteção de dados</h1>
        <p className="muted">Transparência sobre dados tratados na web e nos alertas pelo Telegram.</p>

        <h2>Quais dados tratamos</h2>
        <ul>
          <li>
            <strong>Buscas de voos:</strong> origem, destino, datas, passageiros e cabine, usados apenas para responder à
            sua busca. Não ficam associados a você.
          </li>
          <li>
            <strong>Carteira de pontos e custo do milheiro:</strong> programa, saldo, validade e custo do milheiro que
            você informar ficam salvos somente no seu navegador (<code>localStorage</code>) e nunca são enviados aos
            nossos servidores.
          </li>
          <li>
            <strong>Alertas no Telegram (opcional):</strong> quando você conecta o bot oficial do Travel Vision e aceita
            receber avisos, armazenamos apenas o identificador do chat (<code>telegram_chat_id</code>), seu username
            público opcional, a data do consentimento e as regras de alerta configuradas por você.
          </li>
          <li>
            <strong>Preferência de tema:</strong> claro ou escuro, guardada apenas no seu navegador.
          </li>
        </ul>

        <h2>Dados coletados pelos robôs</h2>
        <p>
          Os coletores consultam apenas informações públicas de voos, preços e câmbio em fontes autorizadas (como Banco
          Central PTAX, AirLabs, Travelpayouts e APIs hospedadas licenciadas). Nenhum dado pessoal é coletado por eles.
        </p>

        <h2>Redirecionamento a companhias e parceiros</h2>
        <p>
          O Travel Vision não vende passagens. Ao clicar em &ldquo;Comprar&rdquo;, você é levado ao site oficial da
          companhia aérea ou parceiro brasileiro, que possui sua própria política de privacidade.
        </p>

        <h2>Como o Travel Vision ganha dinheiro</h2>
        <p>
          Usar o Travel Vision é gratuito. Quando você compra uma passagem por um link nosso, o parceiro (agência ou
          companhia) pode nos pagar uma comissão. Isso não altera o preço exibido para você.
        </p>

        <h2>Sua localização</h2>
        <p>
          Na página inicial, podemos identificar automaticamente a cidade ou região aproximada pelos cabeçalhos da
          infraestrutura de hospedagem apenas em memória (sem gravar IP e sem pedir permissão de GPS) para priorizar
          ofertas saindo do aeroporto mais próximo. Se você escolher outro aeroporto ou permitir GPS na busca, a sua
          escolha manual sempre prevalece e fica salva apenas no navegador.
        </p>

        <h2>O que nunca pedimos</h2>
        <p>
          Login, senha, CPF ou códigos de programas de fidelidade, bancos ou cartões. Se alguém pedir esses dados em
          nome do Travel Vision, não informe.
        </p>

        <h2>Finalidade e compartilhamento</h2>
        <p>
          Exibir resultados de busca, calcular o custo do milheiro, indicar quando vale emitir com milhas ou dinheiro e
          enviar alertas de preço solicitados por você. Não vendemos nem compartilhamos dados pessoais com terceiros
          para fins publicitários.
        </p>

        <h2>Seus direitos e exclusão imediata</h2>
        <p>
          Você pode apagar sua carteira a qualquer momento na página da carteira (limpando o armazenamento local do
          navegador). Para alertas do Telegram, basta enviar o comando <code>/esquecer</code> no chat do bot (ou
          desconectar pelo site) para excluir imediatamente, em cascata, seu vínculo, suas regras de alerta e o
          histórico de notificações.
        </p>
      </div>
    </div>
  );
}
