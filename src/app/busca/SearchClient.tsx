"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RoutePair } from "@/components/AirportInput";
import { createQueryGate, type AppliedQuery } from "@/components/appliedQuery";
import { cashBreakEvenNote, parseUserCpm, type CashBreakEvenNote } from "@/components/cashBreakEven";
import { DateRangeField, shortLabel } from "@/components/DatePicker";
import { ago, AvailabilityBadge, dateTime, FreshBadge, money, OpportunityBadge } from "@/components/FareBadges";
import { brl, brl2, duration, int, toDecimalInput } from "@/components/format";
import { ProgramMatches, UnreviewedNote } from "@/components/PartnerExplorer";
import { PartnerLink } from "@/components/PartnerLink";
import { PopularRoutes } from "@/components/PopularRoutes";
import { PriceCalendar } from "@/components/PriceCalendar";
import { RouteLoader } from "@/components/RouteLoader";
import { isConfirmingTariff, shouldAutoConfirmTariff, shouldShowSortTabs } from "@/components/searchHelpers";
import { TelegramConnectSheet } from "@/components/TelegramConnect";
import { TelegramIcon } from "@/components/TelegramIcon";
import type { AssistantWatchDraft } from "@/components/assistantAlertDraft";
import { SelectPopover } from "@/components/ui/SelectPopover";
import { Sheet } from "@/components/ui/Sheet";
import { rememberOrigin, useHomeAirport } from "@/components/useHomeAirport";
import { MAX_MILHEIRO_BRL, MIN_MILHEIRO_BRL, useSavedMilheiro } from "@/components/userMilheiro";
import { airportSummary } from "@/components/airportSummary";
import { benchmarkForProgram } from "@/core/cpm/benchmarks";
import type { ProgramMatch } from "@/core/partners/partners";
import { calendarLevels } from "@/core/pricing";
import { resolveBrazilianPartnerAction, sanitizeBrazilianSeller } from "@/core/search/brazilBookingLinks";
import type { Modality, SearchResponse, Trip, TripLeg } from "@/core/search/flights";
import { isBookableCivilDate, isValidCivilDate } from "@/core/search/query";
import { CABIN_LABEL, type Cabin } from "@/core/types";

// Busca consolidada: dinheiro e milhas de todas as fontes conectadas, só com
// dados reais. Ida e volta aparece como viagem completa, com preço total.

interface Form {
  origin: string;
  destination: string;
  departDate: string;
  returnDate: string;
  roundTrip: boolean;
  cabin: Cabin | "any";
}

type Sort = "melhor" | "barato" | "rapido" | "milhas";
type DayPart = "madrugada" | "manha" | "tarde" | "noite";
const DAY_PARTS: { id: DayPart; label: string; from: number; to: number }[] = [
  { id: "madrugada", label: "Madrugada (0h–6h)", from: 0, to: 6 },
  { id: "manha", label: "Manhã (6h–12h)", from: 6, to: 12 },
  { id: "tarde", label: "Tarde (12h–18h)", from: 12, to: 18 },
  { id: "noite", label: "Noite (18h–24h)", from: 18, to: 24 },
];

const STATUS_LABEL: Record<Modality["status"], string> = {
  com_resultados: "Com resultados",
  sem_resultados: "Sem preços para esta busca",
  sem_fonte: "Ainda sem preço ao vivo",
  indisponivel: "Fonte temporariamente indisponível",
};
const STATUS_CLASS: Record<Modality["status"], string> = { com_resultados: "is-ok", sem_resultados: "is-empty", sem_fonte: "is-off", indisponivel: "is-down" };
const SOURCE_NAME: Record<string, string> = { travelpayouts: "Tarifa parceira", "serpapi-google": "Google Voos" };
const sourceName = (id: string) => id.split("+").map((s) => SOURCE_NAME[s] ?? s).filter((v, i, a) => a.indexOf(v) === i).join(" + ");

function addCivilDays(civilDate: string, days: number): string {
  const d = new Date(`${civilDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function inDays(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const toggle = <T,>(set: Set<T>, v: T) => {
  const n = new Set(set);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
};

/** Hora local de partida como a fonte informou (o texto ISO já vem no fuso da origem). */
function localTime(iso: string | null): string {
  const m = iso ? /T(\d{2}):(\d{2})/.exec(iso) : null;
  return m ? `${m[1]}:${m[2]}` : "—";
}
const localHour = (iso: string | null) => {
  const m = iso ? /T(\d{2})/.exec(iso) : null;
  return m ? Number(m[1]) : null;
};

/** Milheiro de um resgate: o que o cliente informou ou, sem isso, o de referência do programa. */
const milheiroFor = (t: Trip, userCpm: number | null) => userCpm ?? benchmarkForProgram(t.program ?? "");

/** Custo efetivo em R$: dinheiro, ou milhas pelo milheiro (do cliente ou de referência) + taxas. */
function effectiveCost(t: Trip, userCpm: number | null): number | null {
  if (t.kind === "cash") return t.totalBrl;
  if (t.totalMiles == null) return null;
  return (t.totalMiles / 1000) * milheiroFor(t, userCpm) + (t.taxesBrl ?? 0);
}

/** Lê do banco o resultado da busca `qs` (não consulta fornecedores). */
async function fetchSearch(qs: string): Promise<SearchResponse> {
  const res = await fetch(`/api/voos?${qs}`);
  const body = (await res.json()) as SearchResponse & { error?: string };
  if (!res.ok) throw new Error(body.error ?? "Falha na busca");
  return body;
}

/** Pede às fontes preços novos de `qs` e usa a busca já devolvida na resposta (ou relê se vier sem payload). */
async function collectAndReload(qs: string): Promise<{ message: string | null; data: SearchResponse | null }> {
  const res = await fetch(`/api/voos/atualizar?${qs}`, { method: "POST" });
  const body = (await res.json()) as { refreshed?: boolean; message?: string; error?: string; search?: SearchResponse };
  if (!res.ok) throw new Error(body.error ?? "Não foi possível atualizar agora.");
  const data = body.search ?? (body.refreshed ? await fetchSearch(qs) : null);
  return { message: body.message ?? null, data };
}

/** Resultado na tela, sempre junto da consulta aplicada a que pertence. */
interface ShownResult {
  query: AppliedQuery<Form>;
  data: SearchResponse;
}

const maxStops = (t: Trip) => Math.max(t.out.stops ?? 0, t.back?.stops ?? 0);

/** Sem parâmetros: tudo vazio para o usuário escolher (a origem vem da localização). */
function formFromParams(p: URLSearchParams): Form {
  const rawOrigin = (p.get("de") ?? "").trim().toUpperCase();
  const rawDest = (p.get("para") ?? "").trim().toUpperCase();
  const rawIda = (p.get("ida") ?? "").trim();
  const rawVolta = (p.get("volta") ?? "").trim();
  const origin = /^[A-Z]{3}$/.test(rawOrigin) ? rawOrigin : "";
  const destination = /^[A-Z]{3}$/.test(rawDest) ? rawDest : "";
  const departDate = isValidCivilDate(rawIda) ? rawIda : "";
  const returnDate = origin && isValidCivilDate(rawVolta) && (!departDate || rawVolta >= departDate) ? rawVolta : "";
  return {
    origin,
    destination,
    departDate,
    returnDate,
    roundTrip: p.has("de") ? !!rawVolta : true,
    cabin: (p.get("cabine") as Cabin | null) ?? "any",
  };
}

export function SearchClient() {
  const params = useSearchParams();
  const router = useRouter();
  // `form` é o que o cliente está editando; `result.query` é a consulta aplicada que a tela mostra
  const [form, setForm] = useState<Form>(() => formFromParams(params));
  const [mobileFormOpen, setMobileFormOpen] = useState<boolean>(
    () => !(params.get("de") && params.get("para") && params.get("ida")),
  );
  const [gate] = useState(() => createQueryGate<Form>());
  const [result, setResult] = useState<ShownResult | null>(null);
  const data = result?.data ?? null;
  const [pending, setPending] = useState<AppliedQuery<Form> | null>(null); // consulta aplicada ainda carregando
  const loading = pending !== null;
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{
    field: "origin" | "destination" | "departDate" | "returnDate";
    message: string;
  } | null>(null);
  const [refreshing, setRefreshing] = useState<{ running: boolean; message: string } | null>(null);
  const [month, setMonth] = useState(form.departDate.slice(0, 7));

  const [kinds, setKinds] = useState<Set<"cash" | "award">>(new Set());
  const [programs, setPrograms] = useState<Set<string>>(new Set());
  const [carriers, setCarriers] = useState<Set<string>>(new Set());
  const [stopsMax, setStopsMax] = useState(2);
  const [parts, setParts] = useState<Set<DayPart>>(new Set());
  const [singleTicket, setSingleTicket] = useState(false);
  const [confirmedOnly, setConfirmedOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("melhor");
  const { savedMilheiro, setSavedMilheiro } = useSavedMilheiro();
  // null = usa o milheiro salvo do viajante (se existir); string = valor digitado nesta página
  const [milheiroDraft, setMilheiroDraft] = useState<string | null>(null);
  const milheiroText = milheiroDraft ?? (savedMilheiro != null ? toDecimalInput(savedMilheiro) : "");
  const usingSavedMilheiro = milheiroDraft === null && savedMilheiro != null;
  const userCpm = parseUserCpm(milheiroText);
  const canSaveUserCpm =
    userCpm != null &&
    userCpm >= MIN_MILHEIRO_BRL &&
    userCpm <= MAX_MILHEIRO_BRL &&
    (savedMilheiro == null || Math.abs(savedMilheiro - userCpm) >= 0.01);
  const [watchOpen, setWatchOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const queryString = useCallback((f: Form) => {
    const q = new URLSearchParams({ de: f.origin, para: f.destination, ida: f.departDate });
    if (f.roundTrip && f.returnDate) q.set("volta", f.returnDate);
    if (f.cabin !== "any") q.set("cabine", f.cabin);
    return q.toString();
  }, []);

  // primeira abertura, sem busca na URL: origem = aeroporto mais próximo do usuário
  useHomeAirport(!params.get("de"), (code) => setForm((f) => (f.origin ? f : { ...f, origin: code })));

  // buscas já completadas nas fontes nesta visita (não repete a consulta)
  const autoTried = useRef(new Set<string>());

  // coleta em segundo plano da consulta aplicada; se outra for aplicada no meio, a resposta é descartada
  const collectInBackground = useCallback(
    async (query: AppliedQuery<Form>, options?: { confirming?: boolean }) => {
      const message = options?.confirming ? "Confirmando a tarifa…" : "Procurando mais preços para esta viagem…";
      setRefreshing({ running: true, message });
      const out = await gate.settle(query, collectAndReload(query.qs));
      if (out.status === "stale") return;
      autoTried.current.add(query.qs);
      if (out.status === "current" && out.value.data) setResult({ query, data: out.value.data });
      setRefreshing(null);
    },
    [gate],
  );

  const run = useCallback(
    async (f: Form) => {
      const query = gate.apply(f, queryString(f));
      setPending(query);
      setError(null);
      setRefreshing(null);
      const out = await gate.settle(query, fetchSearch(query.qs));
      if (out.status === "stale") return; // outra consulta foi aplicada depois: esta resposta não mexe na tela
      setPending(null);
      if (out.status === "failed") {
        setError(out.error instanceof Error ? out.error.message : "Falha na busca");
        setResult(null);
        return;
      }
      // mostra já o que está no banco e confirma nas fontes ao vivo automaticamente (uma vez por busca)
      setResult({ query, data: out.value });
      setMonth(f.departDate.slice(0, 7));
      setCarriers(new Set());
      setPrograms(new Set());
      if (shouldAutoConfirmTariff({ onDemand: out.value.onDemand, alreadyTried: autoTried.current.has(query.qs) })) {
        void collectInBackground(query, { confirming: out.value.trips.length === 0 });
      }
    },
    [gate, queryString, collectInBackground],
  );

  useEffect(() => {
    if (!params.get("de") && !params.get("para") && !params.get("ida")) return;
    if (!form.origin || !form.destination) {
      setFieldError({ field: !form.origin ? "origin" : "destination", message: !form.origin ? "Escolha o aeroporto de origem." : "Escolha o aeroporto de destino." });
      setMobileFormOpen(true);
      return;
    }
    if (!form.departDate || !isBookableCivilDate(form.departDate)) {
      setFieldError({ field: "departDate", message: "Escolha uma data de ida válida entre hoje e os próximos 12 meses." });
      setMobileFormOpen(true);
      return;
    }
    if (form.roundTrip && (!form.returnDate || !isBookableCivilDate(form.returnDate) || form.returnDate < form.departDate)) {
      setFieldError({ field: "returnDate", message: "Escolha uma data de volta válida, ou mude para só ida." });
      setMobileFormOpen(true);
      return;
    }
    void run(form);
    // busca inicial apenas quando chegou com parâmetros válidos
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function go(f: Form) {
    setForm(f);
    rememberOrigin(f.origin);
    router.replace(`/busca?${queryString(f)}`, { scroll: false });
    void run(f);
  }

  function focusField(id: string) {
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el instanceof HTMLElement) el.focus();
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^[A-Z]{3}$/.test(form.origin)) {
      setFieldError({ field: "origin", message: "Escolha o aeroporto de origem." });
      setMobileFormOpen(true);
      focusField("busca-origin");
      return;
    }
    if (!/^[A-Z]{3}$/.test(form.destination)) {
      setFieldError({ field: "destination", message: "Escolha o aeroporto de destino." });
      setMobileFormOpen(true);
      focusField("busca-dest");
      return;
    }
    if (!form.departDate || !isBookableCivilDate(form.departDate)) {
      setFieldError({
        field: "departDate",
        message: form.departDate ? "Escolha uma data de ida entre hoje e os próximos 12 meses." : "Escolha a data de ida.",
      });
      setMobileFormOpen(true);
      focusField("busca-ida");
      return;
    }
    if (form.roundTrip && (!form.returnDate || !isBookableCivilDate(form.returnDate) || form.returnDate < form.departDate)) {
      setFieldError({ field: "returnDate", message: "Escolha a data de volta, ou mude para só ida." });
      setMobileFormOpen(true);
      focusField("busca-volta");
      return;
    }
    setFieldError(null);
    setMobileFormOpen(false);
    go(form);
  }

  /** Atualiza a busca exibida, nunca o formulário em edição; os filtros escolhidos continuam valendo. */
  async function refreshNow() {
    const query = result?.query;
    if (!query || !gate.isCurrent(query)) return; // outra consulta já está carregando
    setRefreshing({ running: true, message: "Atualizando os preços desta busca…" });
    const out = await gate.settle(query, collectAndReload(query.qs));
    if (out.status === "stale") return;
    if (out.status === "failed") {
      setRefreshing({ running: false, message: "Não foi possível atualizar agora." });
      return;
    }
    if (out.value.data) setResult({ query, data: out.value.data });
    setRefreshing(out.value.message ? { running: false, message: out.value.message } : null);
  }

  const trips = data?.trips ?? [];
  const confirmingTariff = isConfirmingTariff({ tripsCount: trips.length, refreshingRunning: !!refreshing?.running });
  const roundTrip = !!data?.query.returnDate;
  const ida = data?.legs[0] ?? null;
  const volta = data?.legs[1] ?? null;

  const allCarriers = useMemo(
    () => [...new Map(trips.flatMap((t) => [t.out, t.back]).filter((l): l is TripLeg => !!l?.carrier).map((l) => [l.carrier!, l.carrierName ?? l.carrier!])).entries()],
    [trips],
  );
  const allPrograms = useMemo(() => [...new Map(trips.filter((t) => t.program).map((t) => [t.program!, t.programName ?? t.program!])).entries()], [trips]);

  const filtered = useMemo(
    () =>
      trips.filter((t) => {
        if (kinds.size && !kinds.has(t.kind)) return false;
        if (programs.size && t.kind === "award" && !programs.has(t.program ?? "")) return false;
        if (carriers.size && ![t.out.carrier, t.back?.carrier].some((c) => c && carriers.has(c))) return false;
        if (maxStops(t) > stopsMax) return false;
        if (singleTicket && t.ticket === "dois_bilhetes") return false;
        if (confirmedOnly && t.availability !== "confirmada") return false;
        if (parts.size) {
          const h = localHour(t.out.departAt);
          if (h === null || ![...parts].some((p) => {
            const dp = DAY_PARTS.find((x) => x.id === p)!;
            return h >= dp.from && h < dp.to;
          })) return false;
        }
        return true;
      }),
    [trips, kinds, programs, carriers, stopsMax, singleTicket, confirmedOnly, parts],
  );

  // as quatro ordenações, com o melhor valor de cada uma para mostrar na aba
  const sorted = useMemo(() => {
    const cost = (t: Trip) => effectiveCost(t, userCpm) ?? Infinity;
    const dur = (t: Trip) => t.totalDurationMin ?? Infinity;
    const minCost = Math.min(...filtered.map(cost));
    const minDur = Math.min(...filtered.map(dur));
    // "melhor": preço pesa mais que tempo de viagem
    const score = (t: Trip) => cost(t) / minCost + 0.5 * (Number.isFinite(dur(t)) ? dur(t) / minDur : 3);
    const by = (k: (t: Trip) => number) => [...filtered].sort((a, b) => k(a) - k(b));
    return {
      melhor: by(score),
      barato: by(cost),
      rapido: by(dur),
      milhas: by((t) => (t.kind === "award" ? (t.totalMiles ?? Infinity) : Infinity)),
    };
  }, [filtered, userCpm]);
  const list = sorted[sort];
  const hasAward = trips.some((t) => t.kind === "award");
  const hasDirectTrip = trips.some((t) => t.out.stops === 0);
  const activeSearchFilterCount =
    (stopsMax < 2 ? 1 : 0) +
    (singleTicket ? 1 : 0) +
    (kinds.size > 0 ? 1 : 0) +
    (programs.size > 0 ? 1 : 0) +
    (parts.size > 0 ? 1 : 0) +
    (carriers.size > 0 ? 1 : 0) +
    (confirmedOnly ? 1 : 0);
  const renderFilterFields = () => (
    <>
      {(hasAward || hasReference) && (
        <fieldset>
          <legend>Seu custo do milheiro</legend>
          <label className="milheiro">
            R$ por 1.000 milhas (para comparar com dinheiro)
            <input
              className="input"
              type="text"
              name="milheiro"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              placeholder="Ex.: 20"
              aria-describedby="milheiro-hint"
              value={milheiroText}
              onChange={(e) => setMilheiroDraft(e.target.value)}
            />
          </label>
          <p id="milheiro-hint" className="muted price-note" style={{ margin: "var(--space-1) 0 0" }}>
            {usingSavedMilheiro
              ? "Usando seu milheiro salvo em todo o site."
              : userCpm !== null
                ? "Usado nas contas de milhas desta página."
                : milheiroText.trim()
                  ? "Digite só o valor em reais, por exemplo 20 ou 18,50."
                  : "Vazio: usamos o milheiro de referência de cada programa."}
          </p>
          {canSaveUserCpm && userCpm !== null ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: "var(--space-2)" }}
              onClick={() => {
                const saved = setSavedMilheiro(userCpm);
                if (saved != null) setMilheiroDraft(null);
              }}
            >
              Salvar {brl2(userCpm)} no site
            </button>
          ) : null}
        </fieldset>
      )}
      <fieldset>
        <legend>Escalas</legend>
        {[
          [0, "Somente diretos"],
          [1, "Até 1 escala"],
          [2, "Qualquer"],
        ].map(([v, l]) => (
          <label key={v} className="check">
            <input type="radio" name="stops" checked={stopsMax === v} onChange={() => setStopsMax(v as number)} />
            {l}
          </label>
        ))}
      </fieldset>
      {roundTrip && (
        <fieldset>
          <legend>Bilhete</legend>
          <label className="check">
            <input type="checkbox" checked={singleTicket} onChange={(e) => setSingleTicket(e.target.checked)} />
            Só bilhete único de ida e volta
          </label>
        </fieldset>
      )}
      <fieldset>
        <legend>Modalidade</legend>
        {[
          ["cash", "Dinheiro"],
          ["award", "Milhas"],
        ].map(([v, l]) => (
          <label key={v} className="check">
            <input type="checkbox" checked={kinds.has(v as "cash" | "award")} onChange={() => setKinds(toggle(kinds, v as "cash" | "award"))} />
            {l}
          </label>
        ))}
      </fieldset>
      {allPrograms.length > 0 && (
        <fieldset>
          <legend>Programa</legend>
          {allPrograms.map(([id, name]) => (
            <label key={id} className="check">
              <input type="checkbox" checked={programs.has(id)} onChange={() => setPrograms(toggle(programs, id))} />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Horário de partida{roundTrip ? " (ida)" : ""}</legend>
        {DAY_PARTS.map((p) => (
          <label key={p.id} className="check">
            <input type="checkbox" checked={parts.has(p.id)} onChange={() => setParts(toggle(parts, p.id))} />
            {p.label}
          </label>
        ))}
      </fieldset>
      {allCarriers.length > 0 && (
        <fieldset>
          <legend>Companhias</legend>
          {allCarriers.map(([code, name]) => (
            <label key={code} className="check">
              <input type="checkbox" checked={carriers.has(code)} onChange={() => setCarriers(toggle(carriers, code))} />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend>Disponibilidade</legend>
        <label className="check">
          <input type="checkbox" checked={confirmedOnly} onChange={(e) => setConfirmedOnly(e.target.checked)} />
          Só assento confirmado
        </label>
      </fieldset>
    </>
  );
  // ponto de equilíbrio de cada cartão em dinheiro cuja rota tem faixa típica de referência
  const breakEvens = useMemo(() => new Map(trips.map((t) => [t.id, cashBreakEvenNote(t, userCpm)])), [trips, userCpm]);
  const hasReference = [...breakEvens.values()].some((note) => note !== null);
  // ações dentro dos resultados (datas, calendário) partem da busca exibida, não do formulário em edição
  const shownForm = result?.query.params ?? form;

  const calendar = ida ? { days: ida.calendar.days, levels: calendarLevels(ida.calendar.days) } : null;
  const calendarHasData = !!calendar?.days.some((d) => d.lowestAmount !== null);
  const idaFrom = ida?.results.filter((f) => f.brl).map((f) => f.brl!.amount).sort((a, b) => a - b)[0] ?? null;
  const voltaHasAny = !!volta?.calendar.days.some((d) => d.lowestAmount !== null);

  const searchWatchDraft = useMemo<AssistantWatchDraft | null>(() => {
    if (!data || !ida) return null;
    const origin = ida.origin;
    const destination = ida.destination;
    if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination) return null;
    const today = inDays(0);
    const departFrom = data.query.departDate < today ? today : data.query.departDate;
    const departTo =
      data.query.returnDate && data.query.returnDate >= departFrom
        ? data.query.returnDate
        : addCivilDays(departFrom, 7);
    const cabin: Cabin = shownForm.cabin === "any" ? "economy" : shownForm.cabin;
    const cheapestCash = trips
      .filter((t) => t.kind === "cash" && t.totalBrl != null && t.totalBrl > 0)
      .map((t) => t.totalBrl!)
      .sort((a, b) => a - b)[0] ?? idaFrom;
    const maxCashBrl = cheapestCash ? Math.round(cheapestCash * 0.95) : undefined;
    const originCity = airportSummary(origin)?.city ?? origin;
    const destCity = airportSummary(destination)?.city ?? destination;
    const windowLabel = `${departFrom.slice(8)}/${departFrom.slice(5, 7)} a ${departTo.slice(8)}/${departTo.slice(5, 7)}`;
    const thresholdLabel = maxCashBrl
      ? `abaixo de ${brl(maxCashBrl)} (ou resgate vantajoso)`
      : "qualquer queda relevante em milhas ou dinheiro";
    return {
      summary: `${originCity} (${origin}) → ${destCity} (${destination}) · ${CABIN_LABEL[cabin]}`,
      windowLabel,
      thresholdLabel,
      samplePrompt: `${origin} pra ${destCity} · ${windowLabel}`,
      draft: {
        name: `${origin} → ${destination} (${CABIN_LABEL[cabin]})`,
        originIatas: [origin],
        destinationIatas: [destination],
        departFrom,
        departTo,
        cabins: [cabin],
        mode: "both",
        programs: [],
        maxCashBrl,
        directOnly: stopsMax === 0,
        minSeats: 1,
        minDealScore: 60,
        verdictFilter: [],
        cooldownSeconds: 86_400,
        isActive: true,
      },
    };
  }, [data, ida, idaFrom, shownForm.cabin, stopsMax, trips]);

  const canCollapseMobileForm = Boolean(!mobileFormOpen && form.origin && form.destination && form.departDate);

  return (
    <>
      {canCollapseMobileForm ? (
        <div className="card search-mobile-summary" aria-label="Resumo da busca atual">
          <div className="search-mobile-summary-copy">
            <strong className="mono">
              {form.origin} → {form.destination}
            </strong>
            <span className="muted">
              {shortLabel(form.departDate)}
              {form.roundTrip && form.returnDate ? ` – ${shortLabel(form.returnDate)}` : " · só ida"}
              {form.cabin !== "any" ? ` · ${CABIN_LABEL[form.cabin]}` : ""}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setMobileFormOpen(true)}
            aria-expanded={false}
          >
            Editar
          </button>
        </div>
      ) : null}

      <form className={`card search-form search-form-v3${canCollapseMobileForm ? " is-mobile-collapsed" : ""}`} onSubmit={submit}>
        <div className="trip-type" role="group" aria-label="Tipo de viagem">
          {[
            [true, "Ida e volta"],
            [false, "Só ida"],
          ].map(([v, l]) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={form.roundTrip === v}
              className={form.roundTrip === v ? "is-on" : ""}
              onClick={() => {
                setForm({ ...form, roundTrip: v as boolean });
                if (!v && fieldError?.field === "returnDate") setFieldError(null);
              }}
            >
              {l as string}
            </button>
          ))}
        </div>
        <RoutePair
          idPrefix="busca"
          origin={form.origin}
          destination={form.destination}
          originError={fieldError?.field === "origin" ? fieldError.message : undefined}
          destinationError={fieldError?.field === "destination" ? fieldError.message : undefined}
          onChange={(v) => {
            setForm({ ...form, ...v });
            if (fieldError?.field === "origin" && /^[A-Z]{3}$/.test(v.origin)) setFieldError(null);
            if (fieldError?.field === "destination" && /^[A-Z]{3}$/.test(v.destination)) setFieldError(null);
          }}
        />
        <div className="search-dates">
          <div className="search-date-labels">
            <label htmlFor="busca-ida">Ida</label>
            {form.roundTrip && <label htmlFor="busca-volta">Volta</label>}
          </div>
          <DateRangeField
            idPrefix="busca"
            departDate={form.departDate}
            returnDate={form.returnDate}
            roundTrip={form.roundTrip}
            origin={form.origin}
            destination={form.destination}
            departError={fieldError?.field === "departDate" ? fieldError.message : undefined}
            returnError={fieldError?.field === "returnDate" ? fieldError.message : undefined}
            onSwitchOneWay={() => {
              const next = { ...form, roundTrip: false, returnDate: "" };
              setForm(next);
              setFieldError(null);
            }}
            onChange={(v) => {
              setForm({ ...form, ...v });
              if (fieldError?.field === "departDate" && v.departDate) setFieldError(null);
              if (fieldError?.field === "returnDate" && v.returnDate) setFieldError(null);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="cabin">Cabine</label>
          <SelectPopover
            id="cabin"
            ariaLabel="Cabine"
            value={form.cabin}
            minWidth={146}
            options={[
              { value: "any", label: "Qualquer" },
              ...Object.entries(CABIN_LABEL).map(([k, v]) => ({ value: k, label: v })),
            ]}
            onChange={(value) => setForm({ ...form, cabin: value as Cabin | "any" })}
          />
        </div>
        <button className="btn btn-primary search-submit" type="submit" disabled={loading}>
          {loading ? "Buscando…" : "Buscar"}
        </button>
      </form>

      {error && (
        <div className="notice notice-warning" role="alert" style={{ marginTop: "var(--space-4)" }}>
          {error}
        </div>
      )}

      {pending && !data && <RouteLoader from={pending.params.origin} to={pending.params.destination} />}

      {!data && !pending && !loading && !error && (
        <PopularRoutes
          onSelect={(origin, destination) => {
            const departDate = form.departDate || inDays(45);
            const returnDate = form.roundTrip ? (form.returnDate && form.returnDate >= departDate ? form.returnDate : addCivilDays(departDate, 7)) : "";
            const next = { ...form, origin, destination, departDate, returnDate };
            setForm(next);
            setFieldError(null);
            setMobileFormOpen(false);
            go(next);
          }}
        />
      )}

      {data && ida && (
        <>
          <section className="results-head card" aria-label="Resumo da busca">
            <div className="results-head-top">
              <div>
                <h2>
                  {ida.origin} → {ida.destination}
                  {roundTrip ? " · ida e volta" : ""}
                </h2>
                <p className="muted">
                  {shortLabel(data.query.departDate)}
                  {data.query.returnDate ? ` – ${shortLabel(data.query.returnDate)}` : ""} ·{" "}
                  {trips.length
                    ? `${trips.length} ${trips.length === 1 ? "opção real" : "opções reais"}`
                    : confirmingTariff
                      ? "Confirmando a tarifa…"
                      : "nenhuma opção completa com preço real"}
                </p>
              </div>
              <div className="results-head-actions">
                {searchWatchDraft && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm reply-watch-btn"
                    onClick={() => setWatchOpen(true)}
                  >
                    <TelegramIcon size={14} />
                    Me avise sobre esta rota
                  </button>
                )}
                {data.onDemand && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={refreshNow} disabled={loading || !!refreshing?.running}>
                    Atualizar agora
                  </button>
                )}
              </div>
            </div>
            {refreshing && (
              <p className="muted refresh-status" role="status">
                {refreshing.running && <span className="live-dot" aria-hidden />} {refreshing.message}
              </p>
            )}
            <ModalitySummary modalities={data.modalities} confirmingCash={confirmingTariff} />
          </section>

          <div className="search-mobile-filters-bar">
            <button
              type="button"
              className={`btn btn-secondary btn-sm${activeSearchFilterCount > 0 ? " is-active" : ""}`}
              onClick={() => setMobileFiltersOpen(true)}
              aria-expanded={mobileFiltersOpen}
            >
              Filtros{activeSearchFilterCount > 0 ? ` (${activeSearchFilterCount})` : ""}
            </button>
          </div>

          <div className="search-layout">
            <aside className="card filters" aria-label="Filtros">
              {renderFilterFields()}
            </aside>

            <div className="stack">
              {filtered.length > 0 && shouldShowSortTabs([sorted.melhor[0], sorted.barato[0], sorted.rapido[0], ...(hasAward ? [sorted.milhas[0]] : [])]) && (
                <div className="sort-tabs" role="tablist" aria-label="Ordenar">
                  {(
                    [
                      ["melhor", "Melhor", sorted.melhor[0]],
                      ["barato", "Mais barato", sorted.barato[0]],
                      ["rapido", "Mais rápido", sorted.rapido[0]],
                      ...(hasAward ? [["milhas", "Menos milhas", sorted.milhas[0]] as const] : []),
                    ] as const
                  ).map(([id, label, top]) => (
                    <button key={id} type="button" role="tab" aria-selected={sort === id} className={sort === id ? "is-on" : ""} onClick={() => setSort(id as Sort)}>
                      <span className="sort-label">{label}</span>
                      {top && (
                        <span className="sort-value">
                          {id === "milhas" && top.totalMiles != null ? `${int(top.totalMiles)} milhas` : top.totalBrl != null ? brl(top.totalBrl) : top.totalMiles != null ? `${int(top.totalMiles)} mi` : "—"}
                          {top.totalDurationMin ? ` · ${duration(roundTrip && top.back ? Math.round(top.totalDurationMin / 2) : top.totalDurationMin)}${roundTrip && top.back ? " média" : ""}` : ""}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              <section aria-label="Resultados" aria-busy={loading || confirmingTariff}>
                {list.length > 0 ? (
                  list.map((t) => <TripCard key={t.id} t={t} userCpm={userCpm} breakEven={breakEvens.get(t.id) ?? null} />)
                ) : confirmingTariff ? (
                  <div className="card empty-state confirming-state" role="status" aria-live="polite">
                    <p className="confirming-title">
                      <span className="live-dot" aria-hidden /> Confirmando a tarifa…
                    </p>
                    <p className="muted">Verificando o preço real e as datas próximas para esta rota.</p>
                  </div>
                ) : trips.length > 0 ? (
                  <div className="card empty-state">
                    <p>Nenhuma opção com esses filtros.</p>
                    <p className="muted">Ajuste os filtros ao lado.</p>
                  </div>
                ) : (
                  <EmptyTrips
                    roundTrip={roundTrip}
                    idaFrom={idaFrom}
                    voltaHasAny={voltaHasAny}
                    calendarHasData={calendarHasData}
                    returnDate={data.query.returnDate}
                    departDate={data.query.departDate}
                    returnOptions={(volta?.calendar.days ?? []).filter((d) => d.lowestAmount !== null && d.date >= data.query.departDate)}
                    departOptions={(ida.calendar.days ?? []).filter((d) => d.lowestAmount !== null)}
                    onReturn={(d) => go({ ...shownForm, returnDate: d })}
                    onDepart={(d) => go({ ...shownForm, departDate: d, returnDate: shownForm.returnDate && shownForm.returnDate < d ? "" : shownForm.returnDate })}
                    onOneWay={() => go({ ...shownForm, roundTrip: false })}
                    onWatch={searchWatchDraft ? () => setWatchOpen(true) : undefined}
                  />
                )}
              </section>

              {!roundTrip && (
                <div className="nearby" aria-label="Datas próximas">
                  {ida.nearby.map((n) => (
                    <button key={n.date} type="button" className={`nearby-day ${n.date === ida.date ? "is-on" : ""}`} onClick={() => go({ ...shownForm, departDate: n.date })}>
                      <span>{new Date(`${n.date}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" })}</span>
                      <strong>{n.lowestBrl !== null ? brl(n.lowestBrl) : "—"}</strong>
                    </button>
                  ))}
                </div>
              )}

              {calendar && !roundTrip && (
                <div className="calendar-wrap">
                  <PriceCalendar
                    month={month}
                    days={calendar.days}
                    levels={calendar.levels}
                    selected={ida.date}
                    onSelect={(d) => go({ ...shownForm, departDate: d })}
                    onMonthChange={(m) => {
                      setMonth(m);
                      go({ ...shownForm, departDate: `${m}-01` < inDays(0) ? inDays(0) : `${m}-01` });
                    }}
                  />
                  {!calendarHasData && (
                    <p className="muted calendar-note">
                      {confirmingTariff ? "Confirmando os preços do mês…" : "Ainda não há preços reais coletados neste mês."}
                    </p>
                  )}
                </div>
              )}

              <RoutePartners origin={ida.origin} destination={ida.destination} hasDirectTrip={hasDirectTrip} />
            </div>
          </div>
          {mobileFiltersOpen ? (
            <Sheet id="mobile-search-filters" label="Filtros" onClose={() => setMobileFiltersOpen(false)}>
              <div className="filters search-mobile-sheet-filters">
                {renderFilterFields()}
                <div className="search-mobile-sheet-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setMobileFiltersOpen(false)}>
                    Ver {list.length} {list.length === 1 ? "opção" : "opções"}
                  </button>
                </div>
              </div>
            </Sheet>
          ) : null}
          {watchOpen && searchWatchDraft ? (
            <TelegramConnectSheet watchDraft={searchWatchDraft} onClose={() => setWatchOpen(false)} />
          ) : null}
        </>
      )}
    </>
  );
}

/** Exibe apenas modalidades com fonte ativa (dinheiro e programas de milhas conectados). */
function ModalitySummary({ modalities, confirmingCash = false }: { modalities: Modality[]; confirmingCash?: boolean }) {
  const shown = modalities.filter((m) => m.kind === "cash" || m.status !== "sem_fonte");
  if (!shown.length) return null;
  return (
    <div className="modality-summary">
      <ul className="modality-list">
        {shown.map((m) => {
          const isConfirming = confirmingCash && m.kind === "cash" && m.status === "sem_resultados";
          return (
            <li key={m.id} className={`modality ${isConfirming ? "is-ok" : STATUS_CLASS[m.status]}`} title={m.detail}>
              <span className="modality-name">{m.kind === "award" ? `Milhas · ${m.label}` : m.label}</span>
              <span className="modality-status">{isConfirming ? "Confirmando a tarifa…" : STATUS_LABEL[m.status]}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** As datas com preço real mais próximas da escolhida, para trocar com um clique. */
function closest(days: { date: string; lowestAmount: number | null }[], target: string, n = 6) {
  const t = Date.parse(target);
  return [...days].sort((a, b) => Math.abs(Date.parse(a.date) - t) - Math.abs(Date.parse(b.date) - t)).slice(0, n).sort((a, b) => a.date.localeCompare(b.date));
}

function DateChips(p: { title: string; days: { date: string; lowestAmount: number | null }[]; onPick: (d: string) => void }) {
  if (!p.days.length) return null;
  return (
    <div className="date-chips">
      <span className="date-chips-title">{p.title}</span>
      <div className="date-chips-list">
        {p.days.map((d) => (
          <button key={d.date} type="button" className="date-chip" onClick={() => p.onPick(d.date)}>
            <span>{shortLabel(d.date)}</span>
            <strong>{brl(d.lowestAmount!)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

function EmptyTrips(p: {
  roundTrip: boolean;
  idaFrom: number | null;
  voltaHasAny: boolean;
  calendarHasData: boolean;
  returnDate: string | null;
  departDate: string;
  returnOptions: { date: string; lowestAmount: number | null }[];
  departOptions: { date: string; lowestAmount: number | null }[];
  onReturn: (d: string) => void;
  onDepart: (d: string) => void;
  onOneWay: () => void;
  onWatch?: () => void;
}) {
  if (p.roundTrip && p.idaFrom !== null) {
    return (
      <div className="card empty-state">
        <p>Achamos a ida a partir de {brl(p.idaFrom)}, mas ainda não há preço real para a volta em {shortLabel(p.returnDate!)}.</p>
        <DateChips title="Voltas com preço real perto dessa data (preço só da volta):" days={closest(p.returnOptions, p.returnDate!)} onPick={p.onReturn} />
        {!p.returnOptions.length && <p className="muted">Tente outra data de volta ou veja só a ida.</p>}
        <button type="button" className="btn btn-ghost btn-sm" onClick={p.onOneWay}>
          Ver só a ida
        </button>
      </div>
    );
  }
  return (
    <div className="card empty-state">
      <p>{p.calendarHasData ? "Sem preço real neste dia, mas há em outras datas." : "Ainda não há preço real para esta busca."}</p>
      {p.calendarHasData ? (
        <DateChips title="Idas com preço real perto dessa data:" days={closest(p.departOptions, p.departDate)} onPick={p.onDepart} />
      ) : (
        <p className="muted">
          Só mostramos preço real, e ainda não encontramos um para esta rota.{" "}
          {p.onWatch ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={p.onWatch} style={{ marginTop: "var(--space-3)", display: "inline-flex" }}>
              Vigiar esta rota no Telegram
            </button>
          ) : (
            <>
              <Link href="/explorar?telegram=1">Crie um alerta no Telegram</Link> para saber quando aparecer.
            </>
          )}
        </p>
      )}
    </div>
  );
}

function LegRow({ leg, label }: { leg: TripLeg; label?: string }) {
  return (
    <div className="trip-leg">
      {label && <span className="trip-leg-label">{label}</span>}
      <div className="trip-leg-carrier">
        <span className="carrier-mark" aria-hidden>
          {(leg.carrier ?? "?").slice(0, 2)}
        </span>
        <span>
          {leg.carrierName ?? "Companhia não informada"}
          {leg.flightNumbers && <span className="muted"> · {leg.flightNumbers}</span>}
        </span>
      </div>
      <div className="leg">
        <div>
          <div className="leg-time">{localTime(leg.departAt)}</div>
          <div className="muted">
            {leg.origin} · {shortLabel(leg.date)}
          </div>
        </div>
        <div className="leg-line">
          <span>
            {leg.durationMin ? duration(leg.durationMin) : "duração ?"} · {leg.stops === 0 ? "direto" : leg.stops != null ? `${leg.stops} escala${leg.stops > 1 ? "s" : ""}` : "escalas ?"}
          </span>
        </div>
        <div style={{ textAlign: "right" }}>
          {leg.arriveAt ? (
            <>
              <div className="leg-time">
                {localTime(leg.arriveAt)}
                {leg.arriveAt.slice(0, 10) > leg.date && (
                  <sup className="muted" title="Chega em outro dia">
                    {" "}+{Math.round((Date.parse(leg.arriveAt.slice(0, 10)) - Date.parse(leg.date)) / 86_400_000)}
                  </sup>
                )}
              </div>
              <div className="muted">{leg.destination}</div>
            </>
          ) : (
            <div className="leg-time">{leg.destination}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function TripCard({ t, userCpm, breakEven }: { t: Trip; userCpm: number | null; breakEven: CashBreakEvenNote | null }) {
  const cost = t.kind === "award" ? effectiveCost(t, userCpm) : null;
  const two = t.ticket === "dois_bilhetes";
  return (
    <article className="card trip-card">
      <div className="trip-main">
        <div className="result-top">
          <span className={`badge ${t.kind === "cash" ? "" : "badge-program"}`}>{t.kind === "cash" ? "Dinheiro" : t.programName}</span>
          {t.back && <span className="badge">{two ? "2 bilhetes só de ida" : "Bilhete único ida e volta"}</span>}
          <AvailabilityBadge value={t.availability} />
          {t.recent && <FreshBadge />}
          {t.opportunity && <OpportunityBadge />}
        </div>
        <LegRow leg={t.out} label={t.back ? "Ida" : undefined} />
        {t.back && <LegRow leg={t.back} label="Volta" />}
      </div>
      <div className="trip-price">
        {t.kind === "cash" ? (
          <div className="price">{t.totalBrl != null ? brl(t.totalBrl) : "—"}</div>
        ) : (
          <>
            <div className="price">{t.totalMiles != null ? `${int(t.totalMiles)} milhas` : "—"}</div>
            <div className="muted price-note">+ {t.taxesBrl != null ? brl(t.taxesBrl) : "taxas não informadas"}</div>
          </>
        )}
        <div className="muted price-note">{t.back ? "total ida e volta, por adulto" : "por adulto, só ida"}</div>
        {cost !== null && (
          <div className="muted price-note">
            custo efetivo ≈ {brl(cost)} {userCpm !== null ? `no seu milheiro (${brl2(userCpm)})` : `no milheiro de referência (${brl2(milheiroFor(t, null))})`}
          </div>
        )}
        <details className="trip-price-details">
          <summary>Detalhes do preço</summary>
          <div className="trip-price-details-body">
            {two && t.kind === "cash" && (
              <div className="muted price-note">
                ida {t.offers[0].brl != null ? brl(t.offers[0].brl) : "—"} + volta {t.offers[1].brl != null ? brl(t.offers[1].brl) : "—"}
              </div>
            )}
            {t.offers[0].fx && t.offers[0].cashAmount != null && t.offers[0].cashCurrency && (
              <div className="muted price-note">
                {money(t.offers[0].cashAmount, t.offers[0].cashCurrency)} · PTAX {t.offers[0].fx.sell.toFixed(4).replace(".", ",")} de {dateTime(t.offers[0].fx.quotedAt)}
              </div>
            )}
            {[...new Set(t.offers.map((o) => sanitizeBrazilianSeller(o.seller)).filter(Boolean))].length > 0 && (
              <div className="muted price-note">
                vendido por {[...new Set(t.offers.map((o) => sanitizeBrazilianSeller(o.seller)).filter(Boolean))].join(" e ")}
              </div>
            )}
            <div className="muted price-note">
              {sourceName(t.offers.map((o) => o.sourceId).join("+"))} · atualizado {ago(t.observedAt)}
            </div>
            {t.alsoFrom.length > 0 && (
              <div className="also-from">
                <span className="muted">Também em:</span>
                {t.alsoFrom.map((a, i) => {
                  const cleanSeller = sanitizeBrazilianSeller(a.seller);
                  return (
                    <span key={i}>
                      {sourceName(a.sourceId)}
                      {cleanSeller ? ` (${cleanSeller})` : ""}{" "}
                      {a.totalBrl != null ? brl(a.totalBrl) : a.totalMiles != null ? `${int(a.totalMiles)} milhas` : ""}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </details>
        <div className="trip-actions">
          {t.offers.map((o, i) => {
            if (t.kind === "cash") {
              const leg = two ? (i === 0 ? t.out : t.back ?? t.out) : t.out;
              const returnDate = two ? null : (t.back?.date ?? null);
              const cabin = (leg.cabin && leg.cabin in CABIN_LABEL ? leg.cabin : "economy") as Cabin;
              const br = resolveBrazilianPartnerAction({
                rawUrl: o.url,
                origin: leg.origin,
                destination: leg.destination,
                departDate: leg.date,
                returnDate,
                cabin,
                carrier: leg.carrier,
                carrierName: leg.carrierName,
              });
              const buttonLabel = two
                ? i === 0
                  ? `Comprar ida · ${br.targetName}`
                  : `Comprar volta · ${br.targetName}`
                : br.label;
              return (
                <PartnerLink key={o.key} className="btn btn-primary btn-sm" href={br.url}>
                  {buttonLabel}
                </PartnerLink>
              );
            }
            return o.url ? (
              <PartnerLink key={o.key} className="btn btn-primary btn-sm" href={o.url}>
                {two ? (i === 0 ? "Ver ida" : "Ver volta") : "Emitir no programa"}
              </PartnerLink>
            ) : null;
          })}
        </div>
        {two && <p className="muted price-note trip-warn">Dois bilhetes: compre separadamente; mudanças em um não protegem o outro.</p>}
      </div>
      {breakEven && (
        <div className="trip-breakeven">
          <p className="trip-breakeven-text">{breakEven.text}</p>
          <p className="muted price-note trip-breakeven-assumption">{breakEven.assumption}</p>
        </div>
      )}
    </article>
  );
}

interface PartnersAnswer {
  status: "ok" | "sem_malha" | "sem_voo_direto" | "limite" | "erro";
  airlines?: { code: string; name: string; weekly: number }[];
  programs?: ProgramMatch[];
  fetchedAt?: string | null;
  partial?: boolean;
  unreviewed: { id: string; name: string; alliance: string | null; url: string }[];
}

/** Quem voa direto na rota (malha AirLabs) e quais programas emitem nessas companhias. */
function RoutePartners({ origin, destination, hasDirectTrip = false }: { origin: string; destination: string; hasDirectTrip?: boolean }) {
  const [data, setData] = useState<PartnersAnswer | null>(null);
  const [loading, setLoading] = useState(false);
  // a rota exibida pode mudar com a consulta anterior ainda em voo: só a resposta da rota atual entra
  const [gate] = useState(() => createQueryGate<{ origin: string; destination: string }>());
  const load = useCallback(
    async (consult: boolean) => {
      const query = gate.apply({ origin, destination }, `de=${origin}&para=${destination}${consult ? "&consultar=1" : ""}`);
      setLoading(true);
      const out = await gate.settle(query, fetch(`/api/parceiros?${query.qs}`).then((r) => r.json() as Promise<PartnersAnswer>));
      if (out.status === "stale") return;
      setData(out.status === "current" ? out.value : { status: "erro", unreviewed: [] });
      setLoading(false);
    },
    [gate, origin, destination],
  );
  useEffect(() => {
    void load(false);
  }, [load]);

  // Evita contradição quando já há voo direto exibido nos resultados e a malha parcial não listou a companhia
  if (data?.status === "sem_voo_direto" && hasDirectTrip) return null;

  return (
    <section className="card route-partners" aria-label="Programas que levam ao destino">
      <h3>Com milhas: quem pode levar você de {origin} a {destination}</h3>
      {loading || !data ? (
        <p className="muted">Carregando…</p>
      ) : data.status === "sem_malha" ? (
        <div className="partner-empty">
          <p className="muted">Ainda não mapeamos quais companhias voam direto saindo de {origin}.</p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load(true)}>
            Descobrir quem voa direto nesta rota
          </button>
        </div>
      ) : data.status === "sem_voo_direto" ? (
        <p className="muted">
          Nenhum voo direto {origin} → {destination} na malha consultada{data.partial ? " (malha parcial: pode faltar alguma companhia)" : ""}. Veja as
          conexões em <Link href={`/explorar?de=${origin}&conexoes=1#mapa`}>Explorar destinos</Link>.
        </p>
      ) : data.status === "limite" ? (
        <p className="muted">A consulta de rotas não está disponível hoje. Tente de novo amanhã.</p>
      ) : data.status === "erro" ? (
        <p className="muted">Não foi possível consultar agora.</p>
      ) : (
        <>
          <p className="muted partner-how">
            Voam direto: {data.airlines!.map((a) => `${a.name} (${a.weekly}x/semana)`).join(", ")}
            {data.partial ? " · malha parcial" : ""} · rotas da AirLabs, {ago(data.fetchedAt)}.
          </p>
          <ProgramMatches programs={data.programs!} />
          <p className="muted partner-note">Parceria indica que é possível emitir; a disponibilidade de assento-prêmio depende da companhia e da data.</p>
        </>
      )}
      {data && data.status !== "erro" && <UnreviewedNote list={data.unreviewed} />}
    </section>
  );
}
