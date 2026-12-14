"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Parsed, PlaceRef } from "@/core/assistant/parse";
import type { AssistantAwardOption, AssistantReply } from "@/core/assistant/reply";
import {
  assistantInlineChoices,
  chatTurnKey,
  DEFAULT_ASSISTANT_EXAMPLES,
  pickAssistantExamples,
} from "./assistantHelpers";
import { awardHubPlacement } from "./awardHubPlacement";
import { buildAssistantAlertDraft, type AssistantWatchDraft } from "./assistantAlertDraft";
import { OriginPicker } from "./OriginPicker";
import { conversationOrigin, originChangePlan, previousForHome, rebuildOriginText, withOrigin } from "./originConversation";
import { readRememberedOrigin } from "./originHelpers";
import { TelegramConnectSheet } from "./TelegramConnect";
import { TelegramIcon } from "./TelegramIcon";
import { rememberOrigin, useHomeAirport } from "./useHomeAirport";

// Assistente de viagem: o usuário escreve do jeito dele e recebe a resposta com os
// voos. A conversa fica só no navegador (sessionStorage); o servidor não guarda nada.
// A origem ("Saindo de") vem da última escolha do cliente; a localização só é pedida
// quando ele clica em "Usar minha localização". A conversa rola junto com a página.
// O "Saindo de" e a conversa usam sempre a mesma origem (ver originConversation.ts).

interface Message {
  id: number;
  role: "user" | "assistant";
  text?: string;
  reply?: AssistantReply;
  pending?: boolean;
  updating?: boolean;
  error?: string;
}

const STORAGE = "tv:assistente";

let nextId = 1;

const lastParsed = (list: Message[]) => [...list].reverse().find((m) => m.reply)?.reply?.parsed ?? null;

const postAssistant = async (body: unknown) => {
  const res = await fetch("/api/assistente", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const reply = (await res.json()) as AssistantReply & { error?: string };
  if (!res.ok) throw new Error(reply.error ?? "Não consegui responder agora.");
  return reply;
};

/** Nome da cidade para mostrar na conversa; sem resposta, fica só o código. */
const placeRef = async (code: string): Promise<PlaceRef> => {
  try {
    const res = await fetch(`/api/aeroportos?codigo=${code}`);
    const place = res.ok ? ((await res.json()) as { city?: unknown } | null) : null;
    const city = typeof place?.city === "string" ? place.city.trim() : "";
    return { code, label: city ? `${city} (${code})` : code };
  } catch {
    return { code, label: code };
  }
};

export function Assistant({ initialQuery }: { initialQuery?: string } = {}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [examples, setExamples] = useState<readonly string[]>(DEFAULT_ASSISTANT_EXAMPLES);
  const [text, setText] = useState("");
  const [home, setHome] = useState<string | null>(null);
  const [watchDraft, setWatchDraft] = useState<AssistantWatchDraft | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const initialSentRef = useRef<string | null>(null);
  // a página só acompanha a conversa depois que o cliente pergunta algo nesta visita
  const follow = useRef(false);
  const followedTurn = useRef<string | null>(null);
  // origem trocada enquanto uma resposta ainda chegava: refaz a pergunta quando ela chegar
  const deferredOrigin = useRef<string | null>(null);

  useHomeAirport(true, (code) => setHome(code));

  useEffect(() => {
    setExamples(pickAssistantExamples());
  }, []);

  // conversa da sessão (só neste navegador)
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE) ?? "[]") as Message[];
      if (saved.length) {
        nextId = Math.max(...saved.map((m) => m.id)) + 1;
        setMessages(saved.map((m) => ({ ...m, pending: false, updating: false })));
      }
    } catch {}
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE, JSON.stringify(messages.slice(-20)));
    } catch {}
    // sem rolagem própria: a página mostra a última fala quando a pergunta sai e quando
    // a resposta chega ("nearest" só rola se ela estiver fora da tela). Nunca ao restaurar.
    const turn = chatTurnKey(messages);
    if (!follow.current || !turn || turn === followedTurn.current) return;
    followedTurn.current = turn;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    chatRef.current?.lastElementChild?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }, [messages]);

  const patch = (id: number, p: Partial<Message>) => setMessages((list) => list.map((m) => (m.id === id ? { ...m, ...p } : m)));

  // origem que o cliente disse na conversa passa a ser a do "Saindo de" (a não ser que ele
  // tenha acabado de escolher outra no seletor enquanto esta resposta chegava)
  const alignOrigin = (parsed: Parsed) => {
    const code = conversationOrigin(parsed);
    if (!code || deferredOrigin.current) return;
    setHome(code);
    rememberOrigin(code);
  };

  /** Mostra a fala do cliente, pergunta ao assistente e preenche a resposta. */
  const ask = async (userText: string, body: Record<string, unknown>) => {
    follow.current = true;
    const userId = nextId++;
    const id = nextId++;
    setMessages((list) => [...list, { id: userId, role: "user", text: userText }, { id, role: "assistant", pending: true }]);
    try {
      const reply = await postAssistant(body);
      patch(id, { pending: false, reply, updating: !!reply.refresh });
      alignOrigin(reply.parsed);
      if (reply.refresh) {
        // busca mais preços nas fontes e responde de novo, com os dados novos
        try {
          await fetch(reply.refresh.url, { method: reply.refresh.method });
          const again = await postAssistant({ parsed: reply.parsed });
          patch(id, { reply: { ...again, summary: reply.summary, assumptions: reply.assumptions }, updating: false });
        } catch {
          patch(id, { updating: false });
        }
      }
    } catch (e) {
      patch(id, { pending: false, error: e instanceof Error ? e.message : "Não consegui responder agora." });
    }
  };

  const send = async (raw: string, options: { origin?: string; keepDraft?: boolean } = {}) => {
    const value = raw.trim();
    if (!value) return;
    if (!options.keepDraft) setText("");
    const origin = options.origin ?? home;
    // continuação de um pedido que saía da origem antiga do "Saindo de": sai da atual
    const previous = previousForHome(lastParsed(messages), origin);
    await ask(value, { text: value, previous, home: origin });
  };

  const reset = () => {
    deferredOrigin.current = null;
    setMessages([]);
    inputRef.current?.focus();
  };

  const pick = (field: "origem" | "destino" | undefined, code: string) => send(field === "origem" ? `e saindo de ${code}` : `e pra ${code}`);

  // Com um pedido aberto, refaz a pergunta saindo da nova cidade. Busca e férias vão como
  // continuação ("e saindo de VIX"); "pra onde ir" é refeito como já foi entendido, só com a
  // nova origem, para não virar outra pergunta. O texto do campo principal fica onde está.
  const applyOrigin = async (code: string) => {
    const previous = lastParsed(messages);
    const plan = originChangePlan(previous, code);
    if (plan.kind === "reask") await send(plan.text, { origin: code, keepDraft: true });
    else if (plan.kind === "rebuild" && previous) {
      const hasOtherGap =
        previous.missing.some((m) => m !== "origem") || previous.ambiguous.some((a) => a.field !== "origem");
      if (hasOtherGap) {
        await send(`e saindo de ${plan.code}`, { origin: plan.code, keepDraft: true });
      } else {
        const origin = await placeRef(plan.code);
        await ask(rebuildOriginText(origin), { parsed: withOrigin(previous, origin) });
      }
    }
  };

  const busy = messages.some((m) => m.pending);

  // "Saindo de": guarda a escolha e passa a mandá-la como origem padrão ("home").
  const chooseOrigin = (code: string) => {
    setHome(code);
    rememberOrigin(code);
    if (busy) deferredOrigin.current = code;
    else void applyOrigin(code);
  };

  // Quando aberto a partir da Home mobile com um pedido já escrito, envia automaticamente uma única vez,
  // lendo a origem salva de forma síncrona para não disparar o primeiro POST com home: null.
  useEffect(() => {
    const q = initialQuery?.trim();
    if (!q || initialSentRef.current === q) return;
    initialSentRef.current = q;
    let savedOrigin = home;
    if (!savedOrigin) {
      try {
        savedOrigin = readRememberedOrigin(window.localStorage);
      } catch {
        savedOrigin = null;
      }
      if (savedOrigin) setHome(savedOrigin);
    }
    void send(q, savedOrigin ? { origin: savedOrigin } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  // a resposta pendente chegou: agora refaz a pergunta com a origem escolhida no meio do caminho
  useEffect(() => {
    const code = deferredOrigin.current;
    if (busy || !code) return;
    deferredOrigin.current = null;
    void applyOrigin(code);
    // applyOrigin é recriado a cada render; só importa rodar quando a espera termina
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  return (
    <section className={`assistant ${messages.length ? "has-chat" : ""}`} aria-label="Assistente de viagem">
      {messages.length > 0 && (
        <div className="assistant-chat" ref={chatRef} aria-live="polite">
          {messages.map((m) =>
            m.role === "user" ? (
              <p key={m.id} className="bubble is-user">
                {m.text}
              </p>
            ) : (
              <div key={m.id} className="bubble is-bot">
                {m.pending ? (
                  <span className="typing" aria-label="Pensando">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : m.error ? (
                  <p>{m.error}</p>
                ) : m.reply ? (
                  <Reply reply={m.reply} updating={!!m.updating} onSend={send} onPick={pick} onWatch={setWatchDraft} />
                ) : null}
              </div>
            ),
          )}
        </div>
      )}

      {(() => {
        const lastMsg = messages[messages.length - 1];
        const askingOrigin =
          !!lastMsg?.reply && !lastMsg.pending && lastMsg.reply.parsed.missing.includes("origem");
        return askingOrigin ? null : <OriginPicker value={home} onChange={chooseOrigin} />;
      })()}

      <form
        className="assistant-bar"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden className="assistant-icon">
          <path d="M21 15.5v-2l-8-5V3.8a1.5 1.5 0 0 0-3 0v4.7l-8 5v2l8-2.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-5Z" fill="currentColor" />
        </svg>
        <input
          ref={inputRef}
          className="assistant-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={messages.length ? "Pergunte de novo ou ajuste..." : "Para onde você quer ir?"}
          aria-label="Escreva o que você procura"
          maxLength={300}
          autoComplete="off"
        />
        <button className="btn btn-primary" type="submit" disabled={!text.trim()}>
          Perguntar
        </button>
      </form>

      {messages.length === 0 ? (
        <div className="assistant-examples">
          {examples.map((e) => (
            <button key={e} type="button" className="chip" onClick={() => send(e)}>
              {e}
            </button>
          ))}
        </div>
      ) : (
        <div className="assistant-foot">
          <span className="muted">Preços reais de fontes autorizadas. A conversa fica só no seu navegador.</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>
            Nova conversa
          </button>
        </div>
      )}
      {watchDraft ? <TelegramConnectSheet watchDraft={watchDraft} onClose={() => setWatchDraft(null)} /> : null}
    </section>
  );
}

function Reply({
  reply,
  updating,
  onSend,
  onPick,
  onWatch,
}: {
  reply: AssistantReply;
  updating: boolean;
  onSend: (t: string) => void;
  onPick: (f: "origem" | "destino" | undefined, code: string) => void;
  onWatch: (draft: AssistantWatchDraft) => void;
}) {
  const amb = reply.parsed.ambiguous[0];
  const searchingFresh = updating && reply.cards.length === 0;
  const watchDraft = !searchingFresh ? buildAssistantAlertDraft(reply) : null;
  const inlineChoices = !searchingFresh
    ? assistantInlineChoices({
        parsed: reply.parsed,
        hasQuestion: !!reply.question,
        hasQuestionOptions: !!reply.question?.options?.length,
      })
    : { originOptions: [], tripTypeOptions: [] };
  return (
    <div className="reply">
      {reply.summary && <p className="reply-summary">{reply.summary}</p>}
      {searchingFresh ? (
        <p className="reply-text reply-updating">
          <span className="live-dot" aria-hidden /> Estou buscando os preços mais atualizados…
        </p>
      ) : (
        reply.text && <p className="reply-text">{reply.text}</p>
      )}
      {!searchingFresh && reply.question?.options && (
        <div className="chip-row">
          {reply.question.options.map((o) => (
            <button key={o.code} type="button" className="chip" onClick={() => onPick(amb?.field, o.code)}>
              {o.label}
            </button>
          ))}
        </div>
      )}
      {!searchingFresh && inlineChoices.originOptions.length > 0 && (
        <div className="chip-row" aria-label="Escolher cidade de partida">
          {inlineChoices.originOptions.map((o) => (
            <button key={o.code} type="button" className="chip" onClick={() => onPick("origem", o.code)}>
              {o.label}
            </button>
          ))}
        </div>
      )}
      {reply.cards.length > 0 && (
        <ul className="reply-cards">
          {reply.cards.map((c, i) => {
            const inner = (
              <>
                <span className="reply-card-main">
                  <strong>{c.title}</strong>
                  <span className="muted">{c.subtitle}</span>
                  {(c.note || c.badge) && <span className="reply-card-note">{[c.badge, c.note].filter(Boolean).join(" · ")}</span>}
                </span>
                {c.price && <span className="reply-card-price">{c.price}</span>}
              </>
            );
            return <li key={i}>{c.href ? <Link className="reply-card" href={c.href}>{inner}</Link> : <div className="reply-card">{inner}</div>}</li>;
          })}
        </ul>
      )}
      {!searchingFresh && reply.awardOptions && reply.awardOptions.length > 0 && (
        <AwardOptions options={reply.awardOptions} origin={reply.parsed.origin?.code ?? null} link={reply.awardLink ?? null} />
      )}
      {!searchingFresh && reply.milesRef && <p className="reply-miles">{reply.milesRef}</p>}
      {updating && !searchingFresh && (
        <p className="muted reply-updating">
          <span className="live-dot" aria-hidden /> Estou buscando os preços mais atualizados…
        </p>
      )}
      {!searchingFresh && reply.assumptions && <p className="muted reply-assumed">{reply.assumptions}</p>}
      {!searchingFresh && inlineChoices.tripTypeOptions.length > 0 && (
        <div className="chip-row reply-trip-choices" aria-label="Tipo de viagem">
          <span className="chip is-current" aria-current="true">
            Só ida
          </span>
          {inlineChoices.tripTypeOptions.map((opt) => (
            <button key={opt.label} type="button" className="chip" onClick={() => onSend(opt.prompt)}>
              {opt.label}
            </button>
          ))}
        </div>
      )}
      {!searchingFresh && (
        <div className="reply-actions">
          {watchDraft && (
            <button
              type="button"
              className="btn btn-primary btn-sm reply-watch-btn"
              onClick={() => onWatch(watchDraft)}
              data-testid="assistant-watch-route-btn"
            >
              <TelegramIcon size={14} />
              Me avise sobre esta rota
            </button>
          )}
          {reply.link && (
            <Link className="btn btn-ghost btn-sm" href={reply.link.href}>
              {reply.link.label}
            </Link>
          )}
          {inlineChoices.originOptions.length === 0 &&
            reply.suggestions.map((s) => (
              <button key={s} type="button" className="chip" onClick={() => onSend(s)}>
                {s}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

const milesFmt = new Intl.NumberFormat("pt-BR");
const CABIN_LABEL: Record<AssistantAwardOption["cabin"], string> = {
  economy: "Econômica",
  premium_economy: "Premium",
  business: "Executiva",
  first: "Primeira",
};

const milesRange = (range: { min: number; max: number } | null, value: number) =>
  range ? `${milesFmt.format(range.min)}–${milesFmt.format(range.max)}` : milesFmt.format(value);


/**
 * Programas da Award API v2 em lista escaneável: milhas da viagem inteira em destaque (só ida ou ida e volta),
 * por trecho ao lado, selo honesto da evidência e os bancos brasileiros que transferem para o programa.
 */
function AwardOptions({
  options,
  origin,
  link,
}: {
  options: AssistantAwardOption[];
  origin: string | null;
  link: { label: string; href: string } | null;
}) {
  const first = options[0];
  const roundTrip = first.legs === 2;
  const { headerHub: hub, perRow } = awardHubPlacement(options);
  const taxesUnknown = options.every((o) => o.taxesBrl == null);
  return (
    <section className="reply-awards" aria-label="Milhas por programa">
      <header className="reply-awards-head">
        <strong>Milhas por programa</strong>
        <span className="muted">
          {CABIN_LABEL[first.cabin]} · {first.tripLabel}
          {hub ? ` · saindo de ${hub}${origin && origin !== hub ? ` (trecho ${origin} → ${hub} à parte)` : ""}` : ""}
        </span>
      </header>
      <ul className="reply-awards-list">
        {options.map((o) => (
          <li key={`${o.program}-${o.viaHub ?? o.origin}`} className="reply-award">
            <span className="reply-award-main">
              <a className="reply-award-name" href={o.deepLink} target="_blank" rel="noopener noreferrer">
                {o.programName}
              </a>
              <span className={`reply-award-badge is-${o.returnEstimated ? "estimate" : o.evidenceLevel}`}>{o.evidenceLabel}</span>
              {perRow && (
                <span className="reply-award-origin muted">
                  {o.viaHub ? `via ${o.viaHub}${origin && origin !== o.viaHub ? ` (trecho ${origin} → ${o.viaHub} à parte)` : ""}` : `saindo de ${o.origin}`}
                </span>
              )}
              <span className="reply-award-banks muted">
                {o.transferBanks.length
                  ? `Via ${o.transferBanks.map((b) => `${b.bankName} ${b.ratioLabel}`).join(" / ")}`
                  : "Sem banco brasileiro parceiro"}
              </span>
            </span>
            <span className="reply-award-miles">
              <strong>{milesRange(o.milesRangeTotal, o.milesTotal)}</strong>
              <span className="muted">{roundTrip ? `${milesRange(o.milesRangeOneWay, o.milesOneWay)} por trecho` : "milhas"}</span>
            </span>
          </li>
        ))}
      </ul>
      <footer className="reply-awards-foot muted">
        <span>{taxesUnknown ? "Taxas não incluídas · " : ""}Confirme o assento no programa antes de transferir pontos.</span>
        {link && (
          <Link className="reply-awards-link" href={link.href}>
            {link.label}
          </Link>
        )}
      </footer>
    </section>
  );
}
