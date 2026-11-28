"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AirportInput } from "./AirportInput";
import { typedOriginCode, unknownOriginText } from "./originConversation";
import { locateStatusText, originControlText, type LocateState } from "./originHelpers";
import { canUseGeolocation, locateHomeAirport } from "./useHomeAirport";

// "Saindo de [Cidade (IATA) ▾]": a origem que o assistente usa quando a frase não diz
// de onde o cliente sai. Reaproveita a busca de aeroportos do AirportInput. A localização
// só é pedida quando o cliente clica em "Usar minha localização" — nunca ao abrir a página.
// Componente controlado: quem usa guarda a origem (value) e decide o que fazer na troca.

export function OriginPicker({ value, onChange }: { value: string | null; onChange: (code: string) => void }) {
  const id = useId();
  // começa visível (quase todo navegador tem localização) para o layout não pular ao hidratar
  const [canLocate, setCanLocate] = useState(true);
  const [locate, setLocate] = useState<LocateState>({ status: "idle" });
  // texto não reconhecido ao sair do campo (ex.: "vit"): o campo volta à origem atual
  const [hint, setHint] = useState<string | null>(null);
  const [fieldKey, setFieldKey] = useState(0);
  // texto do campo enquanto ele perde o foco: o AirportInput aceita 3 letras quaisquer nessa hora
  const blurText = useRef<string | null>(null);
  const request = useRef(0);
  // a localização chega segundos depois do clique: usa o onChange mais recente, não o da hora do clique
  const latestOnChange = useRef(onChange);
  useEffect(() => {
    latestOnChange.current = onChange;
  });

  // só no navegador (no servidor não dá para saber se há localização) e sem pedir permissão
  useEffect(() => {
    setCanLocate(canUseGeolocation());
    return () => {
      request.current++; // descarta uma localização que chegue depois de sair da página
    };
  }, []);

  const locating = locate.status === "locating";
  const copy = originControlText({ code: value, canLocate, locating });
  const located = locateStatusText(locate);
  const status = hint ? { text: hint, visible: true } : located;

  const choose = (picked: string) => {
    // saiu do campo sem escolher na lista: só vale um código digitado de propósito
    const raw = blurText.current;
    const code = raw === null ? picked : typedOriginCode(raw);
    if (!code) {
      setHint(unknownOriginText(raw ?? ""));
      setFieldKey((k) => k + 1); // volta o campo para a origem atual
      return;
    }
    request.current++; // a escolha na lista vale mais que uma localização ainda pendente
    setLocate({ status: "idle" });
    setHint(null);
    onChange(code);
  };

  const requestLocation = async () => {
    if (locating) return;
    const ticket = ++request.current;
    setHint(null);
    setLocate({ status: "locating" });
    const result = await locateHomeAirport();
    if (ticket !== request.current) return;
    setLocate(result);
    if (result.status === "found") latestOnChange.current(result.code);
  };

  return (
    <div className="origin-picker">
      <div
        className="origin-picker-field"
        // captura (antes do campo) e bolha (depois): marca a escolha feita durante a saída do campo
        onBlurCapture={(e) => {
          blurText.current = e.target instanceof HTMLInputElement ? e.target.value : null;
        }}
        onBlur={() => {
          blurText.current = null;
        }}
      >
        <AirportInput key={fieldKey} id={`${id}-origin`} label={copy.label} value={value ?? ""} placeholder={copy.placeholder} onChange={choose} />
      </div>
      {copy.locate !== "none" && (
        <button
          type="button"
          className={`btn btn-ghost origin-picker-locate${copy.locate === "icon" ? " is-icon" : ""}`}
          onClick={() => void requestLocation()}
          // aria-disabled (e não disabled) para o foco não se perder enquanto procura
          aria-disabled={locating || undefined}
          aria-label={copy.locate === "icon" ? copy.locateLabel : undefined}
          title={copy.locate === "icon" ? copy.locateLabel : undefined}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="12" cy="12" r="2.5" fill="currentColor" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          {copy.locate === "full" && <span>{copy.locateLabel}</span>}
        </button>
      )}
      {/* sempre no DOM: leitor de tela só anuncia mudanças numa região que já existia */}
      <p className={`origin-picker-status${status.visible ? "" : " visually-hidden"}`} role="status">
        {status.text}
      </p>
    </div>
  );
}
