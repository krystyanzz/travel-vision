"use client";

import { useState } from "react";
import { ensureOwnerSession, requestTelegramLink } from "@/lib/exploreApi";
import { TelegramIcon } from "./TelegramIcon";
import { Sheet } from "./ui/Sheet";

type LinkState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; url: string; botUsername: string; expiresAt: string }
  | { status: "error"; message: string };

const EXAMPLES = ["Executiva pra Europa até 90k milhas", "GRU → Lisboa em março abaixo de R$ 3.000"];

function safeTelegramUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "t.me" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Conteúdo do Sheet: explica o bot e gera o link assinado de pareamento sob demanda. */
function TelegramConnectBody() {
  const [state, setState] = useState<LinkState>({ status: "idle" });
  const [copied, setCopied] = useState(false);

  async function connect() {
    setState({ status: "loading" });
    setCopied(false);
    const session = await ensureOwnerSession();
    if (!session.ok) {
      setState({ status: "error", message: "Não foi possível iniciar sua sessão agora. Tente novamente em instantes." });
      return;
    }
    const link = await requestTelegramLink();
    const url = link.ok ? safeTelegramUrl(link.deepLinkUrl) : null;
    if (!link.ok || !url) {
      setState({
        status: "error",
        message:
          !link.ok && link.status === 503
            ? "O bot do Telegram ainda não está disponível neste ambiente. Tente novamente mais tarde."
            : "Não foi possível gerar o link de conexão agora. Tente novamente em instantes.",
      });
      return;
    }
    setState({ status: "ready", url, botUsername: link.botUsername, expiresAt: link.expiresAt });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const expires =
    state.status === "ready" && Number.isFinite(Date.parse(state.expiresAt))
      ? new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(new Date(state.expiresAt))
      : null;

  return (
    <div className="tv-tg-body">
      <div className="tv-tg-hero" aria-hidden="true">
        <TelegramIcon size={22} />
      </div>
      <p className="tv-tg-lead">
        Descreva o alerta em português e o bot vigia milhas e dinheiro por você.
      </p>
      <p className="tv-tg-sub muted">
        Avisamos quando surgir um resgate ou uma tarifa que cabe no seu teto, com o custo do milheiro já calculado.
      </p>
      <ul className="tv-tg-examples" aria-label="Exemplos de alertas">
        {EXAMPLES.map((example) => (
          <li key={example} className="mono">
            “{example}”
          </li>
        ))}
      </ul>

      {state.status === "ready" ? (
        <div className="tv-tg-ready" role="status" data-testid="telegram-link-ready">
          <a className="btn btn-primary tv-tg-cta" href={state.url} target="_blank" rel="noopener noreferrer">
            <TelegramIcon />
            Abrir @{state.botUsername} no Telegram
          </a>
          <label className="tv-tg-copy">
            <span className="visually-hidden">Link de conexão</span>
            <input className="input mono" readOnly value={state.url} onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className="btn btn-secondary" onClick={() => void copy(state.url)}>
              {copied ? "Copiado" : "Copiar"}
            </button>
          </label>
          <p className="tv-tg-note muted">
            Link pessoal e de uso único{expires ? `, válido até ${expires}` : ""}. Você pode desconectar a qualquer momento com
            /esquecer.
          </p>
        </div>
      ) : (
        <>
          <button
            type="button"
            className="btn btn-primary tv-tg-cta"
            onClick={() => void connect()}
            disabled={state.status === "loading"}
            data-testid="telegram-connect-btn"
          >
            <TelegramIcon />
            {state.status === "loading" ? "Gerando link…" : "Conectar no Telegram"}
          </button>
          {state.status === "error" ? (
            <p className="tv-tg-error" role="alert">
              {state.message}
            </p>
          ) : null}
          <p className="tv-tg-note muted">
            Guardamos só o seu chat do Telegram e as preferências de alerta. Nada de senha de programa ou banco.
          </p>
        </>
      )}
    </div>
  );
}

/** Botão contextual "Alertas no Telegram" (Sora glass, alvo de toque >= 44px). */
export function TelegramTrigger({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="btn btn-secondary tv-tg-trigger"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label="Alertas no Telegram"
      data-testid="telegram-alerts-btn"
    >
      <TelegramIcon />
      <span className="tv-tg-label">Alertas no Telegram</span>
      <span className="tv-tg-label-short" aria-hidden="true">
        Telegram
      </span>
    </button>
  );
}

/** Sheet sob demanda (nunca abre sozinho no carregamento, exceto por pedido explícito via `?telegram=1`). */
export function TelegramConnectSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet label="Alertas no Telegram" className="tv-tg-sheet" onClose={onClose}>
      <TelegramConnectBody />
    </Sheet>
  );
}
