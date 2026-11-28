"use client";

import { useId, useRef, type KeyboardEvent } from "react";
import type { CalendarDay, PriceLevel } from "@/core/types";
import { calendarDayLabel, calendarKeyTarget, calendarMonthName } from "./calendarLabels";
import { brl, int, localCivilDate } from "./format";

const DOW = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

// Valor exato na célula: "2,0 mil" escondia a diferença entre R$ 1.992 e R$ 2.023.
function CellPrice({ amount }: { amount: number }) {
  return (
    <>
      <span className="cal-currency">R$ </span>
      {int(Math.round(amount))}
    </>
  );
}

/**
 * Grupo de botões nativos (sem role=grid): cada dia tem nome acessível completo, com dia da semana,
 * preço e nível em texto. Setas ←/→ andam um dia, ↑/↓ uma semana e Home/End vão às pontas do mês.
 */
export function PriceCalendar(props: {
  month: string;
  days: CalendarDay[];
  levels: Record<string, PriceLevel>;
  selected: string;
  onSelect: (date: string) => void;
  onMonthChange: (month: string) => void;
}) {
  const daysRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [y, m] = props.month.split("-").map(Number);
  const offset = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const today = localCivilDate();
  const monthName = calendarMonthName(props.month);
  const label = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  const thisMonth = today.slice(0, 7);
  const min = props.days.reduce<number | null>((acc, d) => (d.lowestAmount !== null && d.date >= today && (acc === null || d.lowestAmount < acc) ? d.lowestAmount : acc), null);
  // a mesma lista decide quais dias são clicáveis e por onde as setas passam
  const available = props.days.map((d) => d.date >= today && d.lowestAmount !== null);

  function onDayKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = calendarKeyTarget(e.key, index, available);
    if (target === null) return;
    e.preventDefault();
    if (target !== index) daysRef.current?.querySelectorAll<HTMLButtonElement>(".cal-day")[target]?.focus();
  }

  return (
    <section className="card" aria-label="Calendário de preços">
      <div className="calendar-head">
        <div>
          <h3 style={{ margin: 0 }} aria-live="polite">
            {label}
          </h3>
          <span id={hintId} className="muted" style={{ fontSize: "0.85rem" }}>
            Menor preço só de ida por adulto{min !== null ? ` · a partir de ${brl(min)}` : ""}
          </span>
        </div>
        <div className="row-actions">
          <button className="btn btn-ghost btn-sm cal-nav" type="button" onClick={() => props.onMonthChange(shiftMonth(props.month, -1))} disabled={props.month <= thisMonth} aria-label="Mês anterior">
            ←
          </button>
          <button className="btn btn-ghost btn-sm cal-nav" type="button" onClick={() => props.onMonthChange(shiftMonth(props.month, 1))} aria-label="Próximo mês">
            →
          </button>
        </div>
      </div>
      <div ref={daysRef} className="calendar" role="group" aria-label={`Dias de ${monthName}`} aria-describedby={hintId}>
        {/* cabeçalho só visual: o dia da semana já está no nome de cada botão */}
        {DOW.map((d) => (
          <div key={d} className="calendar-dow" aria-hidden="true">
            {d}
          </div>
        ))}
        {Array.from({ length: offset }, (_, i) => (
          <div key={`e${i}`} aria-hidden="true" />
        ))}
        {props.days.map((d, i) => {
          const lvl = props.levels[d.date];
          const past = d.date < today;
          const selected = d.date === props.selected;
          return (
            <button
              key={d.date}
              type="button"
              className={`cal-day${lvl ? ` lvl-${lvl}` : ""}${selected ? " is-selected" : ""}`}
              disabled={!available[i]}
              onClick={() => props.onSelect(d.date)}
              onKeyDown={(e) => onDayKeyDown(e, i)}
              aria-label={calendarDayLabel({ date: d.date, lowestAmount: d.lowestAmount, level: lvl, selected, today })}
            >
              <span className="cal-num">{Number(d.date.slice(8))}</span>
              <span className="cal-price">{d.lowestAmount !== null && !past ? <CellPrice amount={d.lowestAmount} /> : "—"}</span>
            </button>
          );
        })}
      </div>
      <div className="legend" style={{ marginTop: "var(--space-3)" }}>
        <span className="badge badge-success">Preço baixo</span>
        <span className="badge">Normal</span>
        <span className="badge badge-danger">Preço alto</span>
      </div>
    </section>
  );
}
