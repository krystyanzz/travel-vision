"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { FareItem } from "@/core/contracts";
import {
  COMMUNITY_MILES_MAX, COMMUNITY_MILES_MIN, COMMUNITY_TAXES_MAX_BRL,
  communityReportCreateResponseSchema,
} from "@/core/contracts/communityReports";
import { CABIN_LABELS, formatShortDate, PROGRAM_OPTIONS } from "./exploreHelpers";

type ReportRoute = Pick<FareItem, "origin" | "destination" | "cabin" | "departDate">;
type Receipt = { id: string; token: string };
const reportPrograms = new Set(["smiles", "latam_pass", "azul_fidelidade", "tap", "avios", "aeroplan", "aadvantage", "flyingblue"]);
const fieldStyle = { width: "100%", minWidth: 0, minHeight: 44, fontSize: 16 };
const buttonStyle = { minHeight: 44, whiteSpace: "normal" } as const;

// Keep the deletion receipt available when the traveller closes and reopens the drawer in this tab.
const tabReceipts = new Map<string, Receipt>();
const receiptsChanged = new EventTarget();

async function reportError(response: Response, fallback: string) {
  const body = await response.json().catch(() => null);
  return new Error(typeof body?.error?.message === "string" ? body.error.message : fallback);
}

export function CommunityReportMiniForm({ route, onChange }: { route: ReportRoute; onChange: () => void }) {
  const { origin, destination, cabin, departDate } = route;
  const routeKey = [origin, destination, cabin, departDate].join("/");
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | undefined>(() => tabReceipts.get(routeKey));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleted, setDeleted] = useState(false);
  const retry = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    const sync = () => setReceipt(tabReceipts.get(routeKey));
    receiptsChanged.addEventListener(routeKey, sync);
    sync();
    return () => receiptsChanged.removeEventListener(routeKey, sync);
  }, [routeKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const taxes = fields.get("taxes");
    const body = JSON.stringify({
      origin, destination, cabin, departDate, program: fields.get("program"), miles: Number(fields.get("miles")),
      ...(taxes ? { taxesBrl: Number(taxes) } : {}),
    });
    setBusy(true);
    setError("");
    setDeleted(false);
    try {
      if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };
      const response = await fetch("/api/v2/awards/reports", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": retry.current.key }, body,
      });
      if (!response.ok) throw await reportError(response, "Não foi possível enviar seu relato.");
      const rawJson = await response.json().catch(() => null);
      const result = communityReportCreateResponseSchema.safeParse(rawJson);
      if (!result.success) throw new Error("Não foi possível confirmar o recibo. Tente o envio novamente.");
      tabReceipts.set(routeKey, { id: result.data.report.id, token: result.data.receiptToken });
      receiptsChanged.dispatchEvent(new Event(routeKey));
      onChange();
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "Falha na conexão. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!receipt || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v2/awards/reports/${encodeURIComponent(receipt.id)}`, {
        method: "DELETE", headers: { "X-Report-Receipt": receipt.token },
      });
      if (!response.ok && response.status !== 404) throw await reportError(response, "Não foi possível excluir o relato.");
      tabReceipts.delete(routeKey);
      receiptsChanged.dispatchEvent(new Event(routeKey));
      retry.current = null;
      setDeleted(true);
      onChange();
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "Falha na conexão. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ minWidth: 0, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
      <button type="button" className="btn btn-ghost" style={buttonStyle} aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(!open)}>
        {receipt ? "Seu relato e recibo" : "Viu um resgate nessa rota? Relatar"}
      </button>
      <div id={panelId} hidden={!open}>
        {receipt ? (
          <div style={{ display: "grid", gap: 8, overflowWrap: "anywhere" }}>
            <strong role="status">Relato enviado</strong>
            <span>Guarde o identificador e o recibo de exclusão (LGPD) antes de sair desta página. Com eles você pode excluir o relato.</span>
            <span>Identificador <code>{receipt.id}</code></span>
            <span>Recibo <code>{receipt.token}</code></span>
            <button type="button" className="btn btn-secondary" style={buttonStyle} disabled={busy} onClick={undo}>
              {busy ? "Excluindo…" : "Desfazer relato"}
            </button>
          </div>
        ) : (
          <form onSubmit={submit} style={{ display: "grid", gap: 10 }}>
            {deleted && <span role="status">Relato excluído.</span>}
            <strong>Vi esse resgate</strong>
            <span>{origin} → {destination} · {formatShortDate(departDate)} · {CABIN_LABELS[cabin]}</span>
            <label>Programa
              <select name="program" className="select" style={fieldStyle} required defaultValue="">
                <option value="" disabled>Selecione o programa</option>
                {PROGRAM_OPTIONS.filter(p => reportPrograms.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label>Milhas por pessoa
              <input name="miles" className="input" style={fieldStyle} type="number" inputMode="numeric"
                min={COMMUNITY_MILES_MIN} max={COMMUNITY_MILES_MAX} step="1" required />
            </label>
            <label>Taxas em reais (opcional)
              <input name="taxes" className="input" style={fieldStyle} type="number" inputMode="decimal"
                min="0" max={COMMUNITY_TAXES_MAX_BRL} step="0.01" />
            </label>
            <button className="btn btn-secondary" style={buttonStyle} type="submit" disabled={busy}>
              {busy ? "Enviando…" : "Enviar relato"}
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}
