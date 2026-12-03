"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Place } from "@/core/airportsDb";

// Campo de origem/destino (combobox ARIA) em estilo lista suspensa limpa:
// código IATA em destaque acima e cidade/nome do aeroporto abaixo, com chevron
// clicável e lista rolável imediata ao focar + busca nos 4 mil aeroportos da base.

const DEFAULT_PLACES: Place[] = [
  { code: "SAO", kind: "city", city: "São Paulo", detail: "Todos os aeroportos (GRU, CGH, VCP)", country: "BR", airports: ["GRU", "CGH", "VCP"] },
  { code: "GRU", kind: "airport", city: "São Paulo", detail: "Guarulhos International Airport", country: "BR" },
  { code: "CGH", kind: "airport", city: "São Paulo", detail: "Aeroporto de Congonhas", country: "BR" },
  { code: "VCP", kind: "airport", city: "Campinas", detail: "Viracopos International Airport", country: "BR" },
  { code: "RIO", kind: "city", city: "Rio de Janeiro", detail: "Todos os aeroportos (GIG, SDU)", country: "BR", airports: ["GIG", "SDU"] },
  { code: "GIG", kind: "airport", city: "Rio de Janeiro", detail: "Galeão International Airport", country: "BR" },
  { code: "SDU", kind: "airport", city: "Rio de Janeiro", detail: "Aeroporto Santos Dumont", country: "BR" },
  { code: "BSB", kind: "airport", city: "Brasília", detail: "Aeroporto Internacional de Brasília", country: "BR" },
  { code: "CNF", kind: "airport", city: "Belo Horizonte", detail: "Aeroporto Internacional de Confins", country: "BR" },
  { code: "VIX", kind: "airport", city: "Vitória", detail: "Aeroporto de Vitória — Eurico de Aguiar Salles", country: "BR" },
  { code: "SSA", kind: "airport", city: "Salvador", detail: "Aeroporto Internacional de Salvador", country: "BR" },
  { code: "REC", kind: "airport", city: "Recife", detail: "Aeroporto Internacional do Recife", country: "BR" },
  { code: "FOR", kind: "airport", city: "Fortaleza", detail: "Aeroporto Internacional de Fortaleza", country: "BR" },
  { code: "POA", kind: "airport", city: "Porto Alegre", detail: "Aeroporto Internacional Salgado Filho", country: "BR" },
  { code: "CWB", kind: "airport", city: "Curitiba", detail: "Aeroporto Internacional Afonso Pena", country: "BR" },
  { code: "FLN", kind: "airport", city: "Florianópolis", detail: "Aeroporto Internacional Hercílio Luz", country: "BR" },
  { code: "LIS", kind: "airport", city: "Lisboa", detail: "Humberto Delgado Airport", country: "PT" },
  { code: "MAD", kind: "airport", city: "Madri", detail: "Adolfo Suárez Madrid-Barajas Airport", country: "ES" },
  { code: "PAR", kind: "city", city: "Paris", detail: "Todos os aeroportos (CDG, ORY)", country: "FR", airports: ["CDG", "ORY"] },
  { code: "CDG", kind: "airport", city: "Paris", detail: "Charles de Gaulle International Airport", country: "FR" },
  { code: "LON", kind: "city", city: "Londres", detail: "Todos os aeroportos (LHR, LGW, STN, LTN, LCY)", country: "GB", airports: ["LHR", "LGW", "STN", "LTN", "LCY"] },
  { code: "LHR", kind: "airport", city: "Londres", detail: "London Heathrow Airport", country: "GB" },
  { code: "FCO", kind: "airport", city: "Roma", detail: "Leonardo da Vinci–Fiumicino Airport", country: "IT" },
  { code: "IST", kind: "airport", city: "Istambul", detail: "Istanbul Airport", country: "TR" },
  { code: "MIA", kind: "airport", city: "Miami", detail: "Miami International Airport", country: "US" },
  { code: "MCO", kind: "airport", city: "Orlando", detail: "Orlando International Airport", country: "US" },
  { code: "NYC", kind: "city", city: "Nova York", detail: "Todos os aeroportos (JFK, EWR, LGA)", country: "US", airports: ["JFK", "EWR", "LGA"] },
  { code: "JFK", kind: "airport", city: "Nova York", detail: "John F. Kennedy International Airport", country: "US" },
  { code: "SCL", kind: "airport", city: "Santiago", detail: "Arturo Merino Benítez International Airport", country: "CL" },
  { code: "EZE", kind: "airport", city: "Buenos Aires", detail: "Ministro Pistarini International Airport", country: "AR" },
];

const known = new Map<string, Place>(DEFAULT_PLACES.map((p) => [p.code, p]));

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Destaca o trecho que casa com a busca (sem acento e sem caixa). */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = norm(query.trim());
  const i = q ? norm(text).indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

const label = (p: Place) => `${p.city} (${p.code})`;

function subtitle(p: Place): string {
  if (p.kind === "city") return `${p.city} — ${p.detail}`;
  const cityNorm = norm(p.city);
  const detailNorm = norm(p.detail);
  if (cityNorm && detailNorm.includes(cityNorm)) return p.detail;
  return p.city ? `${p.city} — ${p.detail}` : p.detail;
}

export function AirportInput(props: {
  id: string;
  label: string;
  value: string;
  onChange: (code: string) => void;
  placeholder?: string;
  /** Mostra o atalho "Explorar destinos" no mapa a partir deste aeroporto. */
  exploreFrom?: string;
  error?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Place | null>(() => known.get(props.value) ?? null);
  const [text, setText] = useState(() => (known.get(props.value) ? label(known.get(props.value)!) : props.value));
  const [dirty, setDirty] = useState(false); // o usuário digitou desde o foco
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Place[]>([]);
  const [resultsFor, setResultsFor] = useState("");
  const [active, setActive] = useState(0);
  const pendingPick = useRef(false);

  // resolve o nome quando o código vem de fora (URL, troca de origem/destino)
  useEffect(() => {
    const code = props.value.toUpperCase();
    if (selected?.code === code) return;
    const hit = known.get(code);
    if (hit) {
      setSelected(hit);
      setText(label(hit));
      return;
    }
    setText(code);
    if (!/^[A-Z]{3}$/.test(code)) return;
    let alive = true;
    fetch(`/api/aeroportos?codigo=${code}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((p: Place | null) => {
        if (!alive || !p) return;
        known.set(p.code, p);
        setSelected(p);
        setText(label(p));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);

  // sugestões conforme digita (base completa de aeroportos)
  useEffect(() => {
    if (!open || !dirty || text.trim().length < 2) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/aeroportos?q=${encodeURIComponent(text)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : []))
        .then((list: Place[]) => {
          for (const p of list) known.set(p.code, p);
          if (pendingPick.current && list[0]) {
            pendingPick.current = false;
            pick(list[0]);
            return;
          }
          setResults(list);
          setResultsFor(text);
          setActive(0);
        })
        .catch(() => {});
    }, 100);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [text, open, dirty]);

  const queryTrim = text.trim();
  const showingDefault = !dirty || queryTrim.length === 0;

  const options = useMemo(() => {
    if (showingDefault) {
      return DEFAULT_PLACES.filter((p) => p.code !== props.exploreFrom);
    }
    if (queryTrim.length === 1) {
      const nq = norm(queryTrim);
      return DEFAULT_PLACES.filter(
        (p) =>
          p.code !== props.exploreFrom &&
          (p.code.toLowerCase().startsWith(nq) || norm(p.city).startsWith(nq) || norm(p.detail).includes(nq)),
      );
    }
    if (results.length > 0 || resultsFor === text) {
      return results;
    }
    // prévia instantânea enquanto a API responde
    const nq = norm(queryTrim);
    return DEFAULT_PLACES.filter(
      (p) =>
        p.code.toLowerCase().includes(nq) || norm(p.city).includes(nq) || norm(p.detail).includes(nq),
    );
  }, [showingDefault, queryTrim, results, resultsFor, text, props.exploreFrom]);

  const exploreHref = props.exploreFrom ? `/explorar?de=${props.exploreFrom}` : null;

  function pick(p: Place) {
    known.set(p.code, p);
    setSelected(p);
    setText(label(p));
    setDirty(false);
    setOpen(false);
    props.onChange(p.code);
  }

  function close() {
    pendingPick.current = false;
    setOpen(false);
    setDirty(false);
    const typed = text.trim().toUpperCase();
    if (dirty && /^[A-Z]{3}$/.test(typed) && typed !== selected?.code) {
      props.onChange(typed);
      return;
    }
    setText(selected ? label(selected) : props.value);
  }

  function toggleDropdown() {
    if (open) {
      close();
      inputRef.current?.blur();
    } else {
      setOpen(true);
      setActive(0);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) setOpen(true);
      const n = options.length;
      if (n) setActive((i) => (e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n));
    } else if (e.key === "Enter") {
      if (open && options[active] && (showingDefault || queryTrim.length === 1 || resultsFor === text)) {
        e.preventDefault();
        pick(options[active]);
      } else if (open && dirty && queryTrim.length >= 2) {
        e.preventDefault();
        pendingPick.current = true;
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        close();
      }
    } else if (e.key === "Tab" && open) {
      if (dirty && options[active] && resultsFor === text) {
        pick(options[active]);
      } else {
        close();
      }
    }
  }

  const expanded = open && (options.length > 0 || !!exploreHref || (dirty && queryTrim.length >= 2));
  const errorId = props.error ? `${props.id}-error` : undefined;

  return (
    <div className="field place-field">
      <label htmlFor={props.id}>{props.label}</label>
      <div className={`place-input-wrap${expanded ? " is-open" : ""}`}>
        <input
          ref={inputRef}
          id={props.id}
          className="input place-input"
          value={text}
          placeholder={props.placeholder ?? "Selecione ou digite o aeroporto"}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-invalid={props.error ? true : undefined}
          aria-describedby={errorId}
          aria-activedescendant={expanded && options[active] ? `${listId}-${active}` : undefined}
          onFocus={(e) => {
            setOpen(true);
            setActive(0);
            e.currentTarget.select();
          }}
          onBlur={close}
          onChange={(e) => {
            setText(e.target.value);
            setDirty(true);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        <button
          type="button"
          className="place-chevron"
          tabIndex={-1}
          aria-label={expanded ? `Fechar lista de ${props.label}` : `Abrir lista de ${props.label}`}
          onMouseDown={(e) => {
            e.preventDefault();
            toggleDropdown();
          }}
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {/* valor real do formulário: o código */}
      <input type="hidden" name={props.id} value={props.value} />
      {expanded && (
        <div className="place-menu">
          <ul id={listId} role="listbox" aria-label={props.label} tabIndex={-1}>
            {options.map((p, i) => (
              <li
                key={p.code}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`place-option${i === active ? " is-active" : ""}${selected?.code === p.code ? " is-selected" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="place-opt-code mono">
                  <Highlight text={p.code} query={dirty ? text : ""} />
                </span>
                <span className="place-opt-name">
                  <Highlight text={subtitle(p)} query={dirty ? text : ""} />
                </span>
              </li>
            ))}
            {dirty && queryTrim.length >= 2 && options.length === 0 && (
              <li className="place-empty">
                {resultsFor === text ? `Nenhum aeroporto encontrado para “${queryTrim}”.` : "Buscando aeroportos…"}
              </li>
            )}
          </ul>
          {exploreHref && (
            <Link href={exploreHref} className="place-explore" onMouseDown={(e) => e.preventDefault()}>
              <span className="place-opt-code">Explorar a partir de {props.exploreFrom}</span>
              <span className="place-opt-name">Ver no mapa todos os voos diretos e com conexão →</span>
            </Link>
          )}
        </div>
      )}
      {props.error ? (
        <p id={errorId} className="field-error" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** Origem e destino lado a lado, com botão de troca centralizado entre os campos. */
export function RoutePair(props: {
  idPrefix: string;
  origin: string;
  destination: string;
  onChange: (v: { origin: string; destination: string }) => void;
  originError?: string;
  destinationError?: string;
}) {
  const [turned, setTurned] = useState(false);
  return (
    <div className="route-pair">
      <AirportInput
        id={`${props.idPrefix}-origin`}
        label="Aeroporto de origem"
        value={props.origin}
        onChange={(origin) => props.onChange({ origin, destination: props.destination })}
        placeholder="Selecione a origem"
        error={props.originError}
      />
      <button
        type="button"
        className={`route-swap ${turned ? "is-turned" : ""}`}
        aria-label="Inverter origem e destino"
        title="Inverter origem e destino"
        onClick={() => {
          setTurned((t) => !t);
          props.onChange({ origin: props.destination, destination: props.origin });
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M7 7h12m0 0-3.5-3.5M19 7l-3.5 3.5M17 17H5m0 0 3.5-3.5M5 17l3.5 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <AirportInput
        id={`${props.idPrefix}-dest`}
        label="Aeroporto de destino"
        value={props.destination}
        onChange={(destination) => props.onChange({ origin: props.origin, destination })}
        placeholder="Selecione o destino"
        exploreFrom={/^[A-Z]{3}$/.test(props.origin) ? props.origin : undefined}
        error={props.destinationError}
      />
    </div>
  );
}
