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
const quietToggleStyle = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 34,
  padding: "4px 10px",
  fontSize: "0.8125rem",
  color: "var(--text-muted)",
  background: "transparent",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-pill)",
  cursor: "pointer",
} as const;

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
  const [copied, setCopied] = useState(false);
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
      setOpen(false);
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
      setOpen(false);
      onChange();
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "Falha na conexão. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  async function copyReceipt() {
    if (!receipt) return;
    try {
      await navigator.clipboard.writeText(`ID: ${receipt.id}\nRecibo: ${receipt.token}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  return (
    <div style={{ minWidth: 0, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        {receipt ? (
          <span role="status" style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
            Relato enviado
          </span>
        ) : deleted ? (
          <span role="status" style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
            Relato excluído
          </span>
        ) : (
          <span style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
            Viu um resgate nessa rota?
          </span>
        )}
        <button
          type="button"
          style={quietToggleStyle}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
        >
          {receipt ? (open ? "Fechar recibo" : "Recibo") : (open ? "Fechar" : "Relatar")}
        </button>
      </div>

      <div id={panelId} hidden={!open} style={{ marginTop: 10 }}>
        {receipt ? (
          <div style={{ display: "grid", gap: 8, overflowWrap: "anywhere", fontSize: "0.8125rem", color: "var(--text-muted)" }}>
            <span>Guarde o recibo LGPD se quiser excluir este relato depois de sair da página.</span>
            <span>ID <code>{receipt.id}</code></span>
            <span>Recibo <code>{receipt.token}</code></span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 2 }}>
              <button type="button" className="btn btn-ghost btn-sm" style={{ minHeight: 38 }} onClick={copyReceipt}>
                {copied ? "Copiado" : "Copiar recibo"}
              </button>
              <button type="button" className="btn btn-secondary btn-sm" style={{ minHeight: 38 }} disabled={busy} onClick={undo}>
                {busy ? "Excluindo…" : "Desfazer relato"}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} style={{ display: "grid", gap: 10 }}>
            <span style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
              {origin} → {destination} · {formatShortDate(departDate)} · {CABIN_LABELS[cabin]}
            </span>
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
        {error && <p role="alert" style={{ marginTop: 8, fontSize: "0.8125rem" }}>{error}</p>}
      </div>
    </div>
  );
}
