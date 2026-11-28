"use client";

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

const EXAMPLES = ["Executiva pra Europa até 90k milhas", "GRU → Lisboa em março abaixo de R$ 3.000"];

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
      <div className="tv-tg-hero" aria-hidden="true">
        <TelegramIcon size={22} />
      </div>

      {watchDraft ? (
        <>
          <p className="tv-tg-lead">Vigiar esta rota no Telegram</p>
          <div className="tv-tg-draft" data-testid="telegram-watch-draft">
            <strong>{watchDraft.summary}</strong>
            <span>Janela: {watchDraft.windowLabel}</span>
            <span>Gatilho: {watchDraft.thresholdLabel}</span>
          </div>
          <p className="tv-tg-sub muted">
            Salvamos esta regra no radar e geramos seu link pessoal do bot para você receber o aviso assim que baixar.
          </p>
        </>
      ) : (
        <>
          <p className="tv-tg-lead">
            Acompanhamento contínuo no Telegram: vigiamos milhas e dinheiro por você.
          </p>
          <p className="tv-tg-sub muted">
            Pesquise livremente no site; no radar contínuo, o bot monitora suas rotas em segundo plano e avisa na hora
            quando o preço cruza o seu teto, já com o ponto de equilíbrio calculado.
          </p>
          <div className="tv-tg-preview" aria-label="Exemplo de alerta entregue pelo bot">
            <span className="tv-tg-preview-eyebrow mono">Amostra de alerta</span>
            <strong>GRU → Lisboa · 03 dez · R$ 1.943</strong>
            <span className="muted">
              Ponto de equilíbrio: vale em milhas abaixo de ~24.000 mi + taxas · verificado na fonte oficial.
            </span>
          </div>
          <ul className="tv-tg-examples" aria-label="Exemplos de pedidos em português">
            {EXAMPLES.map((example) => (
              <li key={example} className="mono">
                “{example}”
              </li>
            ))}
          </ul>
        </>
      )}

      {state.status === "ready" ? (
        <div className="tv-tg-ready" role="status" data-testid="telegram-link-ready">
          {state.ruleSaved ? (
            <p className="tv-tg-saved">
              ✓ Regra salva no radar. Falta só abrir o Telegram abaixo e tocar em <strong>Começar</strong> para ativar os avisos.
            </p>
          ) : null}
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
            Link pessoal e de uso único{expires ? `, válido até ${expires}` : ""}. Você pode pausar ou desconectar a
            qualquer momento com /esquecer.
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
            {state.status === "loading"
              ? watchDraft
                ? "Salvando alerta e gerando link…"
                : "Gerando link…"
              : watchDraft
                ? "Salvar alerta e conectar no Telegram"
                : "Conectar no Telegram"}
          </button>
          {state.status === "error" ? (
            <p className="tv-tg-error" role="alert">
              {state.ruleSaved
                ? `Regra salva no radar, mas o Telegram não conectou agora: ${state.message}`
                : state.message}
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
