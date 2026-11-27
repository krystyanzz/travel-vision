"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { brl2, int, parseDecimalInput, toDecimalInput } from "@/components/format";
import { SelectPopover } from "@/components/ui/SelectPopover";
import { PROGRAMS, programName, routesFrom } from "@/core/miles/programs";
import { compareMilesVsCash, purchaseCostPerThousand, simulateTransfer } from "@/core/miles/simulator";
import { activeTransferBonuses, CURATED_PROMOTIONS } from "@/core/promotions";

/** Calculadoras de transferência e compra: campo vazio conta como zero (o resultado mostra 0). */
function num(s: string): number {
  return parseDecimalInput(s) ?? 0;
}

function NumField(props: { id: string; label: string; value: string; onChange: (v: string) => void; suffix?: string; invalid?: boolean }) {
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
        value={props.value}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.invalid ? "c-missing" : undefined}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </div>
  );
}

const VERDICT = {
  milhas: { text: "Vale mais emitir com milhas", badge: "badge-success" },
  dinheiro: { text: "Vale mais pagar em dinheiro", badge: "badge-danger" },
  empate: { text: "Praticamente empate", badge: "badge-warning" },
} as const;

export function SimulatorClient() {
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

  // Milhas x dinheiro
  const [cash, setCash] = useState("3200");
  const [miles, setMiles] = useState("70000");
  const [taxes, setTaxes] = useState("280");
  const [myCost, setMyCost] = useState<string | null>(null);
  const myCostValue = myCost ?? toDecimalInput(transfer?.costPerThousand ?? 20);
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
    cmpInvalid.cash && "o valor da passagem",
    cmpInvalid.miles && "as milhas do resgate",
    cmpInvalid.taxes && "as taxas (use 0 se não houver)",
    cmpInvalid.myCost && "o seu custo do milheiro (use 0 se ganhou as milhas)",
  ].filter(Boolean);

  return (
    <div className="stack">
      <section className="card" aria-labelledby="t-title">
        <h2 id="t-title" style={{ fontSize: "1.3rem" }}>
          Transferência com bônus
        </h2>
        <div className="form-grid">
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
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="b-title">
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
        </div>
      </section>

      <section className="card" aria-labelledby="c-title">
        <h2 id="c-title" style={{ fontSize: "1.3rem" }}>
          Milhas x dinheiro
        </h2>
        <div className="form-grid">
          <NumField id="c-cash" label="Passagem paga" suffix="R$" value={cash} onChange={setCash} invalid={cmpInvalid.cash} />
          <NumField id="c-miles" label="Milhas do resgate" value={miles} onChange={setMiles} invalid={cmpInvalid.miles} />
          <NumField id="c-tax" label="Taxas do resgate" suffix="R$" value={taxes} onChange={setTaxes} invalid={cmpInvalid.taxes} />
          <NumField id="c-my" label="Seu custo do milheiro" suffix="R$" value={myCostValue} onChange={setMyCost} invalid={cmpInvalid.myCost} />
        </div>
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
                {VERDICT[cmp.verdict].text}
              </span>
            </div>
          </div>
        ) : (
          <p id="c-missing" className="notice notice-warning" role="status" style={{ marginTop: "var(--space-3)" }}>
            Para comparar, informe {cmpMissing.length ? cmpMissing.join(", ") : "valores válidos"}.
          </p>
        )}
      </section>
    </div>
  );
}
