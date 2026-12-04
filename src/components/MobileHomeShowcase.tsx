"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Assistant } from "./Assistant";
import { DEFAULT_ASSISTANT_EXAMPLES } from "./assistantHelpers";
import { brl, brl2 } from "./format";
import { buildHomeBreakEvenView, HOME_BREAK_EVEN_EXAMPLE } from "./homeBreakEven";
import { previewMobileHomeQuery } from "./mobileHomePreview";
import { QuickSearch } from "./QuickSearch";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";
import { Sheet } from "./ui/Sheet";
import { readRememberedOrigin } from "./exploreState";

const FLEX_BARS = [
  { month: "J", pct: 68 },
  { month: "F", pct: 58 },
  { month: "M", pct: 46 },
  { month: "A", pct: 32, best: true },
  { month: "M", pct: 42 },
  { month: "J", pct: 64 },
  { month: "J", pct: 86 },
  { month: "A", pct: 52 },
  { month: "S", pct: 44 },
  { month: "O", pct: 50 },
  { month: "N", pct: 62 },
  { month: "D", pct: 90 },
] as const;

const AIRLINES = ["LATAM", "GOL", "Azul", "TAP", "Copa"] as const;
const WALLET_SLOTS = ["Livelo", "Esfera", "Smiles", "LATAM Pass"] as const;

const BREAK_EVEN = buildHomeBreakEvenView(HOME_BREAK_EVEN_EXAMPLE.defaultCpmBrl);

/**
 * Nova Home Mobile (<= 768px): narrativa editorial focada em demonstrar em segundos
 * os diferenciais reais do Travel Vision (busca em português + cartão ao vivo,
 * conta de milhas pronta + compra direta, Férias flexíveis, alertas no Telegram sem senha,
 * Explorar no mapa e Carteira local privada). Invisível no desktop (>= 769px).
 */
export function MobileHomeShowcase() {
  const [query, setQuery] = useState<string>(DEFAULT_ASSISTANT_EXAMPLES[0]);
  const [rememberedOrigin, setRememberedOrigin] = useState<string | null>(null);
  const [assistantSheetQuery, setAssistantSheetQuery] = useState<string | null>(null);
  const [datesSheetOpen, setDatesSheetOpen] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRememberedOrigin(readRememberedOrigin());
  }, []);

  const parsed = useMemo(
    () => previewMobileHomeQuery(query || DEFAULT_ASSISTANT_EXAMPLES[0], rememberedOrigin),
    [query, rememberedOrigin],
  );

  function submitQuery(raw?: string) {
    const target = (raw ?? query).trim() || DEFAULT_ASSISTANT_EXAMPLES[0];
    setAssistantSheetQuery(target);
  }

  function focusSearchTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(() => inputRef.current?.focus(), 220);
  }

  return (
    <div className="m-home-showcase" data-testid="mobile-home-showcase">
      {/* 1. Hero: a busca em português É a Home */}
      <section className="m-hs-hero" aria-labelledby="m-hs-title">
        <div className="container">
          <p className="m-hs-kicker">
            <span className="m-hs-dot" aria-hidden="true" />
            Passagens em dinheiro e em milhas
          </p>
          <h1 id="m-hs-title" className="m-hs-h1">
            Escreva a viagem como você <span className="m-hs-accent">falaria.</span>
          </h1>
          <p className="m-hs-lead">
            Buscamos em dinheiro e em milhas, dizemos qual compensa mais e levamos você direto ao site da companhia.
          </p>

          <form
            className="m-hs-search"
            onSubmit={(e) => {
              e.preventDefault();
              submitQuery();
            }}
          >
            <label htmlFor="m-hs-input" className="visually-hidden">
              Para onde você quer ir?
            </label>
            <input
              ref={inputRef}
              id="m-hs-input"
              type="text"
              className="m-hs-input"
              placeholder="Para onde você quer ir?"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              enterKeyHint="search"
              autoComplete="off"
            />
            <button type="submit" className="m-hs-submit">
              Buscar
            </button>
          </form>

          <div className="m-hs-chips" role="group" aria-label="Experimente um destes pedidos">
            {DEFAULT_ASSISTANT_EXAMPLES.map((example) => {
              const active = query.trim().toLowerCase() === example.toLowerCase();
              return (
                <button
                  key={example}
                  type="button"
                  className={`m-hs-chip${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => setQuery(example)}
                >
                  {example}
                </button>
              );
            })}
          </div>

          {/* Elemento de assinatura: cartão de embarque ao vivo "A gente entendeu assim" */}
          <div className="m-hs-pass" aria-live="polite">
            <div className="m-hs-pass-head">
              <span className="m-hs-pass-label">A gente entendeu assim</span>
              <span className="m-hs-pass-live">Prévia ao vivo</span>
            </div>

            <div className="m-hs-pass-route">
              <div className="m-hs-pass-end">
                <strong className="mono" translate="no">
                  {parsed.originCode ?? "···"}
                </strong>
                <span>{parsed.originCity ?? "A gente pergunta"}</span>
              </div>
              <div className="m-hs-pass-track" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z" />
                </svg>
              </div>
              <div className="m-hs-pass-end is-dest">
                <strong className="mono" translate="no">
                  {parsed.destCode}
                </strong>
                <span>{parsed.destCity}</span>
              </div>
            </div>

            <dl className="m-hs-pass-meta">
              <div>
                <dt>Quando</dt>
                <dd>{parsed.whenLabel}</dd>
              </div>
              <div>
                <dt>Pagar com</dt>
                <dd>{parsed.paymentLabel}</dd>
              </div>
              <div>
                <dt>Teto</dt>
                <dd>{parsed.capLabel}</dd>
              </div>
            </dl>

            <div className="m-hs-pass-foot">
              <span>Conversa só no seu navegador · fontes oficiais</span>
              <button type="button" className="m-hs-pass-go" onClick={() => submitQuery()}>
                Pesquisar →
              </button>
            </div>
          </div>

          <button
            type="button"
            className="m-hs-dates-link"
            onClick={() => setDatesSheetOpen(true)}
            data-testid="mobile-home-dates-link"
          >
            Já sabe as datas? <strong>Buscar por datas →</strong>
          </button>
        </div>
      </section>

      {/* 2. Dinheiro ou milhas + Compra direta na companhia */}
      <section className="m-hs-sec" aria-labelledby="m-hs-miles-title">
        <div className="container">
          <h2 id="m-hs-miles-title">A conta de milhas já vem feita.</h2>
          <p className="m-hs-sub">
            Em cada tarifa em dinheiro, calculamos até quantas milhas vale emitir com o custo do seu milheiro. Sem planilha.
          </p>

          <div className="m-hs-card">
            <div className="m-hs-card-top">
              <div>
                <strong>
                  {HOME_BREAK_EVEN_EXAMPLE.originCity} → {HOME_BREAK_EVEN_EXAMPLE.destinationCity}
                </strong>
                <span className="mono muted" translate="no">
                  {HOME_BREAK_EVEN_EXAMPLE.origin} → {HOME_BREAK_EVEN_EXAMPLE.destination} · só ida
                </span>
              </div>
              <span className="m-hs-tag">Exemplo ilustrativo</span>
            </div>

            <dl className="m-hs-ledger">
              <div>
                <dt>Tarifa em dinheiro</dt>
                <dd className="mono">{brl(HOME_BREAK_EVEN_EXAMPLE.cashBrl)}</dd>
              </div>
              <div>
                <dt>Taxas estimadas do resgate</dt>
                <dd className="mono">{brl(HOME_BREAK_EVEN_EXAMPLE.estimatedTaxesBrl)}</dd>
              </div>
              <div>
                <dt>Seu custo do milheiro</dt>
                <dd className="mono">{brl2(BREAK_EVEN.cpmBrl)}</dd>
              </div>
            </dl>

            <div className="m-hs-verdict">
              <span className="m-hs-verdict-badge">VALE MILHAS</span>
              <p>
                se o resgate custar até <strong className="mono">{BREAK_EVEN.shortMilesLabel}</strong>. Acima disso,
                pague em dinheiro.
              </p>
            </div>

            <div className="m-hs-honesty">
              <span>
                <strong className="is-live">Resgate disponível</strong> Assento real encontrado
              </span>
              <span>
                <strong className="is-est">Faixa estimada</strong> Referência de tabela
              </span>
            </div>
          </div>

          <div className="m-hs-airlines">
            <p>
              <strong>Decidiu? Compre direto na companhia.</strong>
            </p>
            <div className="m-hs-airline-pills" aria-label="Companhias com encaminhamento direto">
              {AIRLINES.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Férias flexíveis */}
      <section className="m-hs-sec" aria-labelledby="m-hs-flex-title">
        <div className="container">
          <h2 id="m-hs-flex-title">Tem uns dias livres? Achamos a semana mais barata do ano.</h2>
          <p className="m-hs-sub">
            Informe destino e quantos dias pode ficar. Comparamos cada mês para achar a melhor janela de ida e volta.
          </p>

          <div className="m-hs-card">
            <div className="m-hs-card-top">
              <strong>Melhor janela de cada mês</strong>
              <span className="m-hs-tag">Ilustração</span>
            </div>

            <div className="m-hs-bars" aria-hidden="true">
              {FLEX_BARS.map((bar, idx) => (
                <div key={`${bar.month}-${idx}`} className={`m-hs-bar-col${"best" in bar && bar.best ? " is-best" : ""}`}>
                  <div className="m-hs-bar-track">
                    <span className="m-hs-bar-fill" style={{ height: `${bar.pct}%` }} />
                  </div>
                  <span className="m-hs-bar-lbl mono">{bar.month}</span>
                </div>
              ))}
            </div>

            <div className="m-hs-flex-callout">
              <div>
                <span>Melhor janela do período</span>
                <strong>Abril · 7 a 10 dias</strong>
              </div>
              <span className="m-hs-tag">ida e volta</span>
            </div>

            <Link href="/ferias" className="btn btn-primary m-hs-cta">
              Achar minha melhor janela
            </Link>
          </div>
        </div>
      </section>

      {/* 4. Alertas no Telegram */}
      <section className="m-hs-sec" aria-labelledby="m-hs-tg-title">
        <div className="container">
          <h2 id="m-hs-tg-title">Peça um alerta no chat. Sem senha, sem cadastro.</h2>
          <p className="m-hs-sub">
            Nosso bot vigia tarifas e milhas em segundo plano e avisa no Telegram assim que bater seu teto.
          </p>

          <div className="m-hs-card m-hs-chat">
            <div className="m-hs-chat-head">
              <span className="m-hs-chat-avatar" aria-hidden="true">
                <TelegramIcon size={17} />
              </span>
              <div>
                <strong>Travel Vision</strong>
                <span>bot oficial</span>
              </div>
            </div>

            <div className="m-hs-bubble is-user">GRU pra Europa em executiva até 90k milhas</div>
            <div className="m-hs-bubble is-bot">
              <span className="m-hs-bubble-k">Confere se entendi:</span>
              <strong>GRU → Europa · Executiva até 90 mil milhas</strong>
              <span className="m-hs-bubble-ok">Alerta ativado · use /alertas para gerenciar</span>
            </div>

            <ul className="m-hs-tg-points">
              <li>
                <strong>Um toque para conectar</strong> — link pessoal, sem e-mail nem senha.
              </li>
              <li>
                <strong>Peça em português</strong> — rota, cabine, mês e teto de preço ou milhas.
              </li>
              <li>
                <strong>Saia quando quiser</strong> — envie <code className="mono">/esquecer</code> e apagamos tudo.
              </li>
            </ul>

            <button
              type="button"
              className="btn btn-primary m-hs-cta"
              onClick={() => setTelegramOpen(true)}
              aria-haspopup="dialog"
            >
              <TelegramIcon size={17} />
              Criar alerta no Telegram
            </button>
          </div>
        </div>
      </section>

      {/* 5. Explorar no mapa + Carteira privada */}
      <section className="m-hs-sec" aria-labelledby="m-hs-map-title">
        <div className="container">
          <h2 id="m-hs-map-title">Sem destino certo? Abra o mapa da sua cidade.</h2>
          <p className="m-hs-sub">
            Veja para onde dá para voar saindo do seu aeroporto, em dinheiro e em milhas, filtrando por cabine e programa.
          </p>

          <div className="m-hs-card m-hs-map-card">
            <svg viewBox="0 0 340 148" className="m-hs-map-svg" role="img" aria-label="Mapa ilustrativo de rotas saindo de Guarulhos">
              <defs>
                <radialGradient id="m-map-glow" cx="38%" cy="68%" r="60%">
                  <stop offset="0%" stopColor="currentColor" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                </radialGradient>
              </defs>
              <rect width="340" height="148" fill="url(#m-map-glow)" />
              {/* Rotas em arco saindo de GRU */}
              <path d="M 118 112 Q 195 30 286 38" className="m-hs-arc" />
              <path d="M 118 112 Q 90 54 74 30" className="m-hs-arc" />
              <path d="M 118 112 Q 108 66 96 48" className="m-hs-arc" />
              <path d="M 118 112 Q 158 84 192 76" className="m-hs-arc" />
              <path d="M 118 112 Q 86 122 66 130" className="m-hs-arc" />
              {/* Pontos */}
              <circle cx="118" cy="112" r="5" className="m-hs-hub" />
              <text x="128" y="116" className="m-hs-map-lbl is-hub">GRU</text>
              <circle cx="286" cy="38" r="3.5" className="m-hs-dest-dot" />
              <text x="294" y="42" className="m-hs-map-lbl">LIS</text>
              <circle cx="74" cy="30" r="3.5" className="m-hs-dest-dot" />
              <text x="42" y="34" className="m-hs-map-lbl">MCO</text>
              <circle cx="96" cy="48" r="3.5" className="m-hs-dest-dot" />
              <text x="104" y="52" className="m-hs-map-lbl">MIA</text>
              <circle cx="192" cy="76" r="3.5" className="m-hs-dest-dot" />
              <text x="200" y="80" className="m-hs-map-lbl">REC</text>
              <circle cx="66" cy="130" r="3.5" className="m-hs-dest-dot" />
              <text x="36" y="134" className="m-hs-map-lbl">EZE</text>
            </svg>
            <Link href="/explorar" className="btn btn-secondary m-hs-cta">
              Abrir o mapa
            </Link>
          </div>
        </div>
      </section>

      <section className="m-hs-sec" aria-labelledby="m-hs-wallet-title">
        <div className="container">
          <h2 id="m-hs-wallet-title">Seus pontos ficam no seu celular.</h2>
          <p className="m-hs-sub">
            Anote seus saldos e veja quanto dá para reunir em cada companhia. Nada sai do navegador.
          </p>

          <div className="m-hs-card">
            <div className="m-hs-wallet-grid">
              {WALLET_SLOTS.map((prog) => (
                <div key={prog} className="m-hs-wallet-slot">
                  <span>{prog}</span>
                  <strong className="mono muted">seu saldo</strong>
                </div>
              ))}
            </div>
            <p className="m-hs-wallet-note">
              Sem login e sem senha de banco ou programa. Apague tudo com um toque.
            </p>
            <Link href="/carteira" className="btn btn-secondary m-hs-cta">
              Montar minha carteira
            </Link>
          </div>
        </div>
      </section>

      {/* 6. Promessas + ferramentas secundárias + fechamento */}
      <section className="m-hs-sec m-hs-closing" aria-labelledby="m-hs-trust-title">
        <div className="container">
          <h2 id="m-hs-trust-title">O que a gente promete</h2>
          <ul className="m-hs-promises">
            <li>
              <strong>Preço com fonte e horário</strong> — sem tarifa inventada.
            </li>
            <li>
              <strong>Estimativa tem nome</strong> — sempre avisamos quando é faixa de tabela.
            </li>
            <li>
              <strong>Nunca pedimos sua senha</strong> — seus pontos ficam só no seu aparelho.
            </li>
          </ul>

          <div className="m-hs-extra-links">
            <Link href="/simulador" className="m-hs-extra-row">
              <span>Simulador do milheiro</span>
              <span aria-hidden="true">›</span>
            </Link>
            <Link href="/radar" className="m-hs-extra-row">
              <span>Radar de bônus oficiais</span>
              <span aria-hidden="true">›</span>
            </Link>
          </div>

          <div className="m-hs-final">
            <h3>Para onde vamos?</h3>
            <p>Escreva do seu jeito. A gente faz as contas.</p>
            <button type="button" className="btn btn-primary m-hs-cta" onClick={focusSearchTop}>
              Começar a busca
            </button>
          </div>
        </div>
      </section>

      {/* Folha real do Assistente (disparada ao clicar em Buscar no Hero mobile) */}
      {assistantSheetQuery !== null ? (
        <Sheet
          id="mobile-assistant-sheet"
          label="Assistente de viagem"
          onClose={() => setAssistantSheetQuery(null)}
          className="m-search-sheet"
        >
          <div className="m-search-sheet-body">
            <Assistant initialQuery={assistantSheetQuery} />
          </div>
        </Sheet>
      ) : null}

      {/* Folha real de Busca por datas */}
      {datesSheetOpen ? (
        <Sheet
          id="mobile-dates-sheet"
          label="Buscar por datas"
          onClose={() => setDatesSheetOpen(false)}
          className="m-search-sheet"
        >
          <div className="m-search-sheet-body">
            <QuickSearch />
          </div>
        </Sheet>
      ) : null}

      {telegramOpen ? <TelegramConnectSheet onClose={() => setTelegramOpen(false)} /> : null}
    </div>
  );
}
