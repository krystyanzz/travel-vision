"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { brl, brl2, int, parseDecimalInput, toDecimalInput } from "@/components/format";
import {
  breakEvenSentence,
  rangeFitSentence,
  readSimulatorScenario,
  reviewedLabel,
  scenarioCpm,
  scenarioSearchParams,
  scenarioTitle,
  type SimulatorScenario,
} from "@/components/simulatorScenario";
import { SelectPopover } from "@/components/ui/SelectPopover";
import { MAX_MILHEIRO_BRL, MIN_MILHEIRO_BRL, useSavedMilheiro } from "@/components/userMilheiro";
import { breakEvenMiles } from "@/core/cpm/breakEven";
import { PROGRAMS, programName, routesFrom } from "@/core/miles/programs";
import { compareMilesVsCash, purchaseCostPerThousand, simulateTransfer } from "@/core/miles/simulator";
import { activeTransferBonuses, CURATED_PROMOTIONS } from "@/core/promotions";
import { CABIN_LABEL } from "@/core/types";

/** Calculadoras de transferência e compra: campo vazio conta como zero (o resultado mostra 0). */
function num(s: string): number {
  return parseDecimalInput(s) ?? 0;
}

function NumField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  suffix?: string;
  invalid?: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>
        {props.label}
        {props.suffix ? ` (${props.suffix})` : ""}
      </label>
      <input
        id={props.id}
        className="input"
        inputMode="decimal"
        autoComplete="off"
        value={props.value}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.invalid ? "c-missing" : undefined}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={props.onBlur}
      />
    </div>
  );
}

const VERDICT = {
  milhas: { text: "Vale mais emitir com milhas", badge: "badge-success" },
  dinheiro: { text: "Vale mais pagar em dinheiro", badge: "badge-danger" },
  empate: { text: "Praticamente empate", badge: "badge-warning" },
} as const;

// Cenário de referência é faixa típica, não assento: o veredito fica no condicional
const VERDICT_REFERENCE: Record<keyof typeof VERDICT, string> = {
  milhas: "Emitir com milhas compensaria",
  dinheiro: "Pagar em dinheiro valeria mais",
  empate: "Praticamente empate",
};

/** Lê o cenário da URL (?programa=&milhas=&taxas=&ref=&milheiro=); a página envolve em <Suspense>. */
export function SimulatorFromUrl() {
  const params = useSearchParams();
  // só os parâmetros do cenário: um utm_ ou outro extra na URL não apaga o que foi digitado
  const query = scenarioSearchParams(params).toString();
  const scenario = useMemo(() => readSimulatorScenario(new URLSearchParams(query)), [query]);
  // outro cenário pela URL recomeça os campos com os valores novos
  return <SimulatorClient key={query} scenario={scenario} />;
}

export function SimulatorClient({ scenario = null }: { scenario?: SimulatorScenario | null }) {
  const bonuses = useMemo(() => activeTransferBonuses(CURATED_PROMOTIONS), []);
  const banks = PROGRAMS.filter((p) => p.kind === "banco");

  // Transferência
  const [from, setFrom] = useState(banks[0].id);
  const destinations = routesFrom(from);
  const [to, setTo] = useState(destinations[0]?.to ?? "");
  const route = destinations.find((r) => r.to === to) ?? destinations[0];
  const [points, setPoints] = useState("30000");
  const [srcCost, setSrcCost] = useState("35");
  const [bonus, setBonus] = useState<string | null>(null);
  const promoBonus = route ? bonuses[`${route.from}>${route.to}`] ?? 0 : 0;
  const bonusValue = bonus ?? String(promoBonus);
  const transfer = route
    ? simulateTransfer({ points: num(points), sourceCostPerThousand: num(srcCost), ratio: route.ratio, bonusPercent: num(bonusValue) })
    : null;

  // Compra
  const [price, setPrice] = useState("1050");
  const [bought, setBought] = useState("30000");
  const [buyBonus, setBuyBonus] = useState("0");
  const buyCost = purchaseCostPerThousand(num(price), num(bought), num(buyBonus));

  // Milhas x dinheiro. Cenário vindo de uma referência chega sem preço em dinheiro: o cliente
  // informa o que encontrou (nada de preço inventado para fabricar um veredito).
  const reference = scenario?.reference ?? null;
  const fromReference = reference !== null || scenario?.miles != null;
  const [cash, setCash] = useState(fromReference ? "" : "3200");
  // o preço começa vazio no cenário de referência: só marca erro depois que o cliente mexer no campo
  const [cashTouched, setCashTouched] = useState(false);
  const [miles, setMiles] = useState(() => {
    const value = scenario?.miles ?? reference?.typicalMilesFrom;
    return value != null ? String(value) : "70000";
  });
  const [taxes, setTaxes] = useState(() => {
    const value = scenario?.taxesBrl ?? reference?.estimatedTaxesBrl;
    return value != null ? toDecimalInput(value) : "280";
  });
  const { savedMilheiro, setSavedMilheiro } = useSavedMilheiro();
  // Milheiro do cenário: o do cliente (veio no link), o salvo no site ou o de referência do programa.
  // Sem nenhum deles, vale a simulação de transferência logo abaixo.
  const cpmFromScenario = scenario ? scenarioCpm(scenario) : null;
  const [myCost, setMyCost] = useState<string | null>(cpmFromScenario ? toDecimalInput(cpmFromScenario.cpmBrl) : null);
  const usingSavedMilheiro = myCost === null && !cpmFromScenario && savedMilheiro != null;
  const myCostValue =
    myCost ??
    (usingSavedMilheiro
      ? toDecimalInput(savedMilheiro)
      : toDecimalInput(transfer?.costPerThousand ?? 20));
  const myCostIsBenchmark = cpmFromScenario?.basis === "benchmark" && myCost === toDecimalInput(cpmFromScenario.cpmBrl);
  const isSavedValue = (value: number | null) =>
    value != null && savedMilheiro != null && Math.abs(savedMilheiro - value) < 0.01;
  const canSaveMilheiro = (value: number | null): value is number =>
    value != null && Number.isFinite(value) && value >= MIN_MILHEIRO_BRL && value <= MAX_MILHEIRO_BRL;
  // Milhas x dinheiro: sem passagem, milhas e taxas válidas não existe veredito (nada de "economia" com campo vazio)
  const cmpInput = { cash: parseDecimalInput(cash), miles: parseDecimalInput(miles), taxes: parseDecimalInput(taxes), myCost: parseDecimalInput(myCostValue) };
  const cmp =
    cmpInput.cash !== null && cmpInput.miles !== null && cmpInput.taxes !== null && cmpInput.myCost !== null
      ? compareMilesVsCash({ cashPrice: cmpInput.cash, miles: cmpInput.miles, taxes: cmpInput.taxes, myCostPerThousand: cmpInput.myCost })
      : null;
  const cmpInvalid = {
    cash: !(cmpInput.cash !== null && cmpInput.cash > 0),
    miles: !(cmpInput.miles !== null && cmpInput.miles > 0),
    taxes: cmpInput.taxes === null,
    myCost: cmpInput.myCost === null,
  };
  const cmpMissing = [
    cmpInvalid.cash &&
      (fromReference ? "o preço em dinheiro da mesma viagem (mesma cabine, só ida, por passageiro)" : "o valor da passagem"),
    cmpInvalid.miles && "as milhas do resgate",
    cmpInvalid.taxes && "as taxas (use 0 se não houver)",
    cmpInvalid.myCost && "o seu custo do milheiro (use 0 se ganhou as milhas)",
  ].filter(Boolean);
  // Ponto de equilíbrio: até quantas milhas o resgate compensa com esse preço (não depende das milhas digitadas)
  const breakEven =
    cmpInput.cash !== null && cmpInput.taxes !== null && cmpInput.myCost !== null
      ? breakEvenMiles({ cashBrl: cmpInput.cash, taxesBrl: cmpInput.taxes, cpmBrl: cmpInput.myCost })
      : null;
  const fitText = reference ? rangeFitSentence({ from: reference.typicalMilesFrom, to: reference.typicalMilesTo }, breakEven) : null;
  const reviewed = reference ? reviewedLabel(reference.lastReviewed) : null;
  const verdictText = (verdict: keyof typeof VERDICT) => (reference ? VERDICT_REFERENCE[verdict] : VERDICT[verdict].text);

  const transferCard = (
    <section key="transfer" className="card" aria-labelledby="t-title">
      <h2 id="t-title" style={{ fontSize: "1.3rem" }}>
        Transferência com bônus
      </h2>
      <div className="form-grid transfer-fields">
        <div className="field">
          <label htmlFor="t-from">De</label>
          <SelectPopover
            id="t-from"
            ariaLabel="Programa de origem"
            value={from}
            minWidth={160}
            options={banks.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(val) => {
              setFrom(val);
              setTo(routesFrom(val)[0]?.to ?? "");
              setBonus(null);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="t-to">Para</label>
          <SelectPopover
            id="t-to"
            ariaLabel="Programa de destino"
            value={route?.to ?? ""}
            minWidth={160}
            options={destinations.map((r) => ({ value: r.to, label: programName(r.to) }))}
            onChange={(val) => {
              setTo(val);
              setBonus(null);
            }}
          />
        </div>
        <NumField id="t-pts" label="Pontos" value={points} onChange={setPoints} />
        <NumField id="t-cost" label="Custo dos pontos" suffix="R$/mil" value={srcCost} onChange={setSrcCost} />
        <NumField id="t-bonus" label="Bônus" suffix="%" value={bonusValue} onChange={setBonus} />
      </div>
      {promoBonus > 0 && bonus === null && (
        <p className="muted" style={{ marginTop: "var(--space-3)", fontSize: "0.85rem" }}>
          Bônus de {promoBonus}% preenchido com a <Link href="/radar">promoção oficial vigente</Link>.
        </p>
      )}
      {route && !route.verified && (
        <p className="muted" style={{ fontSize: "0.85rem" }}>
          Antes de transferir, confira na página oficial se a conversão é de {route.ratio} para 1.
        </p>
      )}
      {transfer && (
        <div className="result-row">
          <div>
            <span className="label">Milhas recebidas</span>
            <span className="stat num">{int(transfer.milesReceived)}</span>
            <span className="muted">
              {int(transfer.baseMiles)} + {int(transfer.bonusMiles)} de bônus
            </span>
          </div>
          <div>
            <span className="label">Custo total</span>
            <span className="stat num">{brl2(transfer.totalCost)}</span>
          </div>
          <div>
            <span className="label">Custo do milheiro</span>
            <span className="stat num">{brl2(transfer.costPerThousand)}</span>
          </div>
          {canSaveMilheiro(transfer.costPerThousand) ? (
            <div className="sim-save-milheiro">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  const saved = setSavedMilheiro(transfer.costPerThousand);
                  if (saved != null) setMyCost(toDecimalInput(saved));
                }}
              >
                {isSavedValue(transfer.costPerThousand)
                  ? `✓ Milheiro salvo (${brl2(transfer.costPerThousand)})`
                  : `Usar ${brl2(transfer.costPerThousand)} no Explorar e nas ofertas`}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );

  const purchaseCard = (
    <section key="purchase" className="card" aria-labelledby="b-title">
      <h2 id="b-title" style={{ fontSize: "1.3rem" }}>
        Compra de pontos ou milhas
      </h2>
      <div className="form-grid">
        <NumField id="b-price" label="Valor pago" suffix="R$" value={price} onChange={setPrice} />
        <NumField id="b-qty" label="Quantidade comprada" value={bought} onChange={setBought} />
        <NumField id="b-bonus" label="Bônus da compra" suffix="%" value={buyBonus} onChange={setBuyBonus} />
      </div>
      <div className="result-row">
        <div>
          <span className="label">Custo do milheiro</span>
          <span className="stat num">{brl2(buyCost)}</span>
        </div>
        {canSaveMilheiro(buyCost) ? (
          <div className="sim-save-milheiro">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                const saved = setSavedMilheiro(buyCost);
                if (saved != null) setMyCost(toDecimalInput(saved));
              }}
            >
              {isSavedValue(buyCost)
                ? `✓ Milheiro salvo (${brl2(buyCost)})`
                : `Usar ${brl2(buyCost)} no Explorar e nas ofertas`}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );

  const compareCard = (
    <section key="compare" className="card" aria-labelledby="c-title">
      <h2 id="c-title" style={{ fontSize: "1.3rem" }}>
        Milhas x dinheiro
      </h2>
      {scenario ? (
        <div
          className="notice notice-info"
          role="note"
          aria-labelledby="c-scenario-title"
          style={{ display: "grid", justifyContent: "stretch", gap: "var(--space-2)", marginBottom: "var(--space-4)" }}
        >
          <strong id="c-scenario-title">{scenarioTitle(scenario)}</strong>
          {reference ? (
            <span className="muted">
              {CABIN_LABEL[reference.cabin]} · {reference.corridor.label} · só ida · por passageiro · taxas estimadas ≈ {brl(reference.estimatedTaxesBrl)}
              {reviewed ? ` · tabela revisada em ${reviewed}` : ""}
            </span>
          ) : null}
          <span>
            {reference
              ? "Faixa típica de tabela para planejar, não um assento disponível: confirme no programa antes de transferir pontos. "
              : "Valores preenchidos pelo link. "}
            Todos os campos abaixo são editáveis.
          </span>
          {reference ? (
            <div className="row-actions">
              <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setMiles(String(reference.typicalMilesFrom))}>
                Usar o início da faixa ({int(reference.typicalMilesFrom)})
              </button>
              <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setMiles(String(reference.typicalMilesTo))}>
                Usar o fim da faixa ({int(reference.typicalMilesTo)})
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="form-grid">
        <NumField
          id="c-cash"
          label={fromReference ? "Preço em dinheiro da mesma viagem" : "Passagem paga"}
          suffix="R$"
          value={cash}
          onChange={(v) => {
            setCash(v);
            setCashTouched(true);
          }}
          onBlur={() => setCashTouched(true)}
          invalid={cmpInvalid.cash && (!fromReference || cashTouched)}
        />
        <NumField id="c-miles" label="Milhas do resgate" value={miles} onChange={setMiles} invalid={cmpInvalid.miles} />
        <NumField id="c-tax" label="Taxas do resgate" suffix="R$" value={taxes} onChange={setTaxes} invalid={cmpInvalid.taxes} />
        <NumField id="c-my" label="Seu custo do milheiro" suffix="R$" value={myCostValue} onChange={setMyCost} invalid={cmpInvalid.myCost} />
      </div>
      {usingSavedMilheiro && savedMilheiro != null ? (
        <p className="muted" style={{ marginTop: "var(--space-3)", fontSize: "0.85rem" }}>
          Usando seu milheiro salvo ({brl2(savedMilheiro)}) — o mesmo aplicado no Explorar e na gaveta de ofertas.{" "}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setSavedMilheiro(null)}
            style={{ paddingInline: 8, minHeight: 32 }}
          >
            Limpar salvo
          </button>
        </p>
      ) : null}
      {!usingSavedMilheiro && canSaveMilheiro(cmpInput.myCost) && !isSavedValue(cmpInput.myCost) ? (
        <div className="sim-save-milheiro" style={{ marginTop: "var(--space-3)" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setSavedMilheiro(cmpInput.myCost)}
          >
            Salvar {brl2(cmpInput.myCost)} como meu milheiro no site
          </button>
        </div>
      ) : null}
      {scenario && myCost === null && !usingSavedMilheiro ? (
        <p className="muted" style={{ marginTop: "var(--space-3)", fontSize: "0.85rem" }}>
          O custo do milheiro veio da simulação de transferência logo abaixo; troque pelo seu, se for outro.
        </p>
      ) : null}
      {myCostIsBenchmark ? (
        <p className="muted" style={{ marginTop: "var(--space-3)", fontSize: "0.85rem" }}>
          Custo do milheiro de referência do programa (estimativa, o mesmo usado na referência do Explorar). Troque pelo
          que você paga nas suas milhas para um resultado do seu caso.
        </p>
      ) : null}
      {cmp ? (
        <div className="result-row">
          <div>
            <span className="label">Valor obtido por milheiro</span>
            <span className="stat num">{brl2(cmp.valuePerThousand)}</span>
          </div>
          <div>
            <span className="label">Custo do resgate</span>
            <span className="stat num">{brl2(cmp.awardCost)}</span>
          </div>
          <div>
            <span className="label">Economia</span>
            <span className="stat num">{brl2(cmp.savings)}</span>
            <span className={`badge ${VERDICT[cmp.verdict].badge}`} style={{ alignSelf: "flex-start", marginTop: 6 }}>
              {verdictText(cmp.verdict)}
            </span>
          </div>
        </div>
      ) : (
        <p id="c-missing" className="notice notice-warning" role="status" style={{ marginTop: "var(--space-3)" }}>
          Para comparar, informe {cmpMissing.length ? cmpMissing.join(", ") : "valores válidos"}.
        </p>
      )}
      {breakEven ? (
        <p className="muted" style={{ marginTop: "var(--space-3)", marginBottom: 0, fontSize: "0.85rem" }}>
          {breakEvenSentence(breakEven)}
          {fitText ? ` ${fitText}` : ""}
        </p>
      ) : null}
    </section>
  );

  // Quem chega de uma referência vê primeiro a comparação já preenchida
  return <div className="stack">{scenario ? [compareCard, transferCard, purchaseCard] : [transferCard, purchaseCard, compareCard]}</div>;
}
