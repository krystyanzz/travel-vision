"use client";

import Image from "next/image";
import { useState } from "react";
import { createExploreAlert, ensureOwnerSession, requestTelegramLink } from "@/lib/exploreApi";
import type { AssistantWatchDraft } from "./assistantAlertDraft";
import { TelegramIcon } from "./TelegramIcon";
import { Sheet } from "./ui/Sheet";

type LinkState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; url: string; botUsername: string; expiresAt: string; ruleSaved: boolean }
  | { status: "error"; message: string; ruleSaved: boolean };

function safeTelegramUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "t.me" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Conteúdo do Sheet: mostra amostra real de alerta, salva regra pré-preenchida (se houver) e gera o link de pareamento. */
function TelegramConnectBody({ watchDraft }: { watchDraft?: AssistantWatchDraft | null }) {
  const [state, setState] = useState<LinkState>({ status: "idle" });
  const [copied, setCopied] = useState(false);

  async function connect() {
    setState({ status: "loading" });
    setCopied(false);
    const session = await ensureOwnerSession();
    if (!session.ok) {
      setState({
        status: "error",
        ruleSaved: false,
        message: "Não foi possível iniciar sua sessão agora. Tente novamente em instantes.",
      });
      return;
    }

    let ruleSaved = false;
    if (watchDraft) {
      const created = await createExploreAlert(watchDraft.draft);
      if (!created.ok) {
        setState({
          status: "error",
          ruleSaved: false,
          message: created.message || "Não foi possível salvar a regra de alerta agora. Tente novamente.",
        });
        return;
      }
      ruleSaved = true;
    }

    const link = await requestTelegramLink();
    const url = link.ok ? safeTelegramUrl(link.deepLinkUrl) : null;
    if (!link.ok || !url) {
      setState({
        status: "error",
        ruleSaved,
        message:
          !link.ok && link.status === 503
            ? "O bot do Telegram ainda não está disponível neste ambiente. Tente novamente mais tarde."
            : "Não foi possível gerar o link de conexão agora. Tente novamente em instantes.",
      });
      return;
    }
    setState({ status: "ready", url, botUsername: link.botUsername, expiresAt: link.expiresAt, ruleSaved });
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
      <div className="tv-tg-brand">
        <div className="tv-tg-avatar-wrap" aria-hidden="true">
          <Image
            src="/telegram-bot-avatar.png"
            alt=""
            width={64}
            height={64}
            sizes="64px"
            className="tv-tg-avatar"
          />
          <span className="tv-tg-avatar-badge">
            <TelegramIcon size={16} />
          </span>
        </div>
        <span className="tv-tg-bot-pill">
          <TelegramIcon size={13} />
          Bot oficial no Telegram
        </span>
      </div>

      {watchDraft ? (
        <>
          <p className="tv-tg-lead">Avisar esta rota no Telegram</p>
          <div className="tv-tg-draft" data-testid="telegram-watch-draft">
            <strong>{watchDraft.summary}</strong>
            <span>{watchDraft.windowLabel} · {watchDraft.thresholdLabel}</span>
          </div>
        </>
      ) : (
        <>
          <p className="tv-tg-lead">Receba alertas direto no Telegram</p>
          <p className="tv-tg-sub muted">
            Nosso bot vigia milhas e dinheiro em segundo plano e avisa no chat assim que surgir um bom preço.
          </p>
          <div className="tv-tg-chat-hint" aria-label="Exemplo de mensagem para o bot">
            <span className="tv-tg-chat-label">Peça no chat em português</span>
            <p className="tv-tg-chat-bubble">“GRU pra Europa em executiva até 90k milhas”</p>
          </div>
        </>
      )}

      {state.status === "ready" ? (
        <div className="tv-tg-ready" role="status" data-testid="telegram-link-ready">
          {state.ruleSaved ? (
            <p className="tv-tg-saved">
              ✓ Rota salva. Abra o Telegram abaixo e toque em <strong>Começar</strong>.
            </p>
          ) : null}
          <a className="btn btn-primary tv-tg-cta" href={state.url} target="_blank" rel="noopener noreferrer">
            <TelegramIcon size={18} />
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
            Link pessoal de uso único{expires ? ` (até ${expires})` : ""}. Desconecte quando quiser com /esquecer.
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
            <TelegramIcon size={18} />
            {state.status === "loading"
              ? watchDraft
                ? "Salvando e abrindo bot…"
                : "Gerando link do bot…"
              : watchDraft
                ? "Salvar rota e abrir no Telegram"
                : "Abrir bot no Telegram"}
          </button>
          {state.status === "error" ? (
            <p className="tv-tg-error" role="alert">
              {state.ruleSaved
                ? `Regra salva no radar, mas o Telegram não conectou agora: ${state.message}`
                : state.message}
            </p>
          ) : null}
          <p className="tv-tg-note muted">
            Sem senha de banco ou programa. Desconecte quando quiser.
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
export function TelegramConnectSheet({
  onClose,
  watchDraft = null,
}: {
  onClose: () => void;
  watchDraft?: AssistantWatchDraft | null;
}) {
  return (
    <Sheet label={watchDraft ? "Vigiar rota no Telegram" : "Alertas no Telegram"} className="tv-tg-sheet" onClose={onClose}>
      <TelegramConnectBody watchDraft={watchDraft} />
    </Sheet>
  );
}
