import { z } from "zod";
import type { Cabin } from "../../../src/core/contracts";
import type { CommunityReportCreateInput } from "../../../src/core/contracts/communityReports";
import {
  CommunityReportRejected,
  CommunityReportsUnavailable,
  communityTtlHours,
  deleteCommunityReport,
  deleteCommunityReportsForClient,
  getCommunityReportsStore,
  RECEIPT_TOKEN_PATTERN,
  resolveCommunitySecret,
  submitCommunityReport,
  type CommunityReportsStore,
} from "../../../src/core/awards/community";
import { civilDateInSaoPaulo } from "../../../src/core/contracts/communityReports";
import { getAwardProgramMeta } from "../../../src/core/awards/graph";
import { listTransferPromos } from "../../../src/core/awards/promos";
import type { Keyboard } from "./client";
import { httpsUrl } from "./messages";
import { sensitiveInput } from "./parser";

// ---------------------------------------------------------------------------
// Parser determinístico de "/vi" (zero texto livre persistido)
// ---------------------------------------------------------------------------

export const VI_GUIDE = [
  "Para relatar um resgate visto, envie em uma linha:",
  "/vi GRU LIS 20/03/2027 smiles 55k 290 executiva",
  "(origem, destino, data, programa, milhas; taxas em R$ e cabine são opcionais)",
].join("\n");

export type ViField = "origin" | "destination" | "departDate" | "program" | "miles";

export type ViParseResult =
  | { ok: true; input: CommunityReportCreateInput }
  | { ok: false; reason: "sensitive" }
  | { ok: false; reason: "invalid"; missing: ViField[]; unknownToken: boolean };

const CONNECTORS = new Set(["de", "para", "pra", "p/", "->", "→", "-", "em", "por", "com", "no", "na", "e", "+", "milhas",
  "milha", "pontos", "pts", "taxas", "taxa", "r$", "reais", "classe", "cabine", "ida", "só", "so"]);

const CABIN_WORDS: Record<string, Cabin> = {
  economica: "economy", econômica: "economy", eco: "economy", economy: "economy",
  premium: "premium_economy", premium_economy: "premium_economy", "premium-economy": "premium_economy",
  executiva: "business", business: "business", exec: "business",
  primeira: "first", first: "first",
};

/** Junta nomes de programa compostos em um único token antes da tokenização. */
function normalizeCompoundNames(text: string): string {
  return text
    .replace(/\blatam\s+pass\b/gi, "latam_pass")
    .replace(/\bflying\s+blue\b/gi, "flyingblue")
    .replace(/\btudo\s+azul\b/gi, "tudoazul")
    .replace(/\bazul\s+fidelidade\b/gi, "azul_fidelidade")
    .replace(/\btap\s+miles\s*&\s*go\b/gi, "tap")
    .replace(/\bmiles\s*&\s*go\b/gi, "tap")
    .replace(/\bpremium\s+economy\b/gi, "premium_economy")
    .replace(/(\d)\s+mil\b/gi, "$1mil")
    .replace(/\br\$\s+(?=\d)/gi, "r$");
}

function programFromToken(token: string): string | null {
  const meta = getAwardProgramMeta(token.toLowerCase());
  return meta ? meta.id : null;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

function civilDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Aceita `YYYY-MM-DD`, `DD/MM/YYYY`, `DD/MM/YY` e `DD/MM` (próxima ocorrência a partir de hoje). */
export function parseViDate(token: string, now: Date): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(token);
  if (iso) return civilDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const br = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(token);
  if (!br) return null;
  const day = Number(br[1]);
  const month = Number(br[2]);
  if (br[3]) {
    const year = br[3].length === 2 ? 2000 + Number(br[3]) : Number(br[3]);
    return civilDate(year, month, day);
  }
  const today = civilDateInSaoPaulo(now);
  const currentYear = Number(today.slice(0, 4));
  const thisYear = civilDate(currentYear, month, day);
  if (thisYear && thisYear >= today) return thisYear;
  return civilDate(currentYear + 1, month, day);
}

interface NumberToken { value: number; kind: "miles" | "taxes" | "plain" }

function parseNumberToken(token: string): NumberToken | null {
  const lower = token.toLowerCase();
  const money = lower.startsWith("r$");
  const body = money ? lower.slice(2) : lower;
  const scaled = /^(\d+(?:[.,]\d+)?)(k|mil)$/.exec(body);
  if (scaled && !money) {
    const value = Math.round(Number(scaled[1].replace(",", ".")) * 1000);
    return Number.isFinite(value) ? { value, kind: "miles" } : null;
  }
  // 55.000 / 55000 / 1.234,56 / 290,50 / 290.5
  if (/^\d{1,3}(?:\.\d{3})+$/.test(body)) {
    return { value: Number(body.replaceAll(".", "")), kind: money ? "taxes" : "plain" };
  }
  if (/^(?:\d{1,3}(?:\.\d{3})*|\d+),\d{1,2}$/.test(body)) {
    return { value: Number(body.replaceAll(".", "").replace(",", ".")), kind: "taxes" };
  }
  if (/^\d+(?:\.\d{1,2})?$/.test(body)) {
    return { value: Number(body), kind: money || body.includes(".") ? "taxes" : "plain" };
  }
  return null;
}

/**
 * Parse estrito de `/vi`. Somente tokens reconhecidos (IATA, data, programa, números, cabine e conectores)
 * são aceitos; qualquer outro token invalida o relato, garantindo que nenhum texto livre seja persistido.
 */
export function parseViCommand(args: string, now: Date): ViParseResult {
  if (sensitiveInput.test(args)) return { ok: false, reason: "sensitive" };
  const tokens = normalizeCompoundNames(args.trim().slice(0, 240)).split(/\s+/).filter(Boolean);
  const iatas: string[] = [];
  let departDate: string | undefined;
  let program: string | undefined;
  let cabin: Cabin | undefined;
  let miles: number | undefined;
  let taxesBrl: number | undefined;
  let unknownToken = false;

  for (const raw of tokens) {
    const token = raw.replace(/[,;]+$/, "");
    const lower = token.toLowerCase();
    if (!token || CONNECTORS.has(lower)) continue;

    const date = parseViDate(token, now);
    if (date) {
      if (departDate) unknownToken = true;
      departDate = date;
      continue;
    }

    const number = parseNumberToken(token);
    if (number) {
      const asMiles = number.kind === "miles" || (number.kind === "plain" && number.value >= 1000 && miles === undefined);
      if (asMiles && miles === undefined) miles = number.value;
      else if (!asMiles && taxesBrl === undefined) taxesBrl = number.value;
      else unknownToken = true;
      continue;
    }

    const cabinWord = CABIN_WORDS[lower];
    if (cabinWord) {
      if (cabin) unknownToken = true;
      cabin = cabinWord;
      continue;
    }

    const isAlpha3 = /^[A-Za-z]{3}$/.test(token);
    const programId = programFromToken(lower);
    // IATA em maiúsculas tem prioridade enquanto origem/destino não foram preenchidos (ex.: "TAP" vs. programa).
    if (isAlpha3 && iatas.length < 2 && (token === token.toUpperCase() || !programId)) {
      iatas.push(token.toUpperCase());
      continue;
    }
    if (programId) {
      if (program) unknownToken = true;
      program = programId;
      continue;
    }
    unknownToken = true;
  }

  const [origin, destination] = iatas;
  const missing: ViField[] = [];
  if (!origin) missing.push("origin");
  if (!destination) missing.push("destination");
  if (!departDate) missing.push("departDate");
  if (!program) missing.push("program");
  if (miles === undefined) missing.push("miles");
  if (missing.length || unknownToken || !origin || !destination || !departDate || !program || miles === undefined) {
    return { ok: false, reason: "invalid", missing, unknownToken };
  }
  return {
    ok: true,
    input: {
      origin,
      destination,
      departDate,
      cabin: cabin ?? "economy",
      program,
      miles,
      ...(taxesBrl !== undefined ? { taxesBrl } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Formatação PT-BR
// ---------------------------------------------------------------------------

const CABIN_LABEL: Record<Cabin, string> = {
  economy: "Econômica",
  premium_economy: "Premium Economy",
  business: "Executiva",
  first: "Primeira",
};

const FIELD_LABEL: Record<ViField, string> = {
  origin: "origem",
  destination: "destino",
  departDate: "data",
  program: "programa",
  miles: "milhas",
};

const brDate = (civil: string) => `${civil.slice(8, 10)}/${civil.slice(5, 7)}/${civil.slice(0, 4)}`;
const brl = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function guideFor(result: Extract<ViParseResult, { reason: "invalid" }>): string {
  const missing = result.missing.map((field) => FIELD_LABEL[field]);
  const header = missing.length
    ? `Faltou: ${missing.join(", ")}.`
    : "Não entendi parte do relato (use só os campos do exemplo, sem texto livre).";
  return header + "\n\n" + VI_GUIDE;
}

// ---------------------------------------------------------------------------
// Comandos comunitários (/vi, /apagar_relato, /promos)
// ---------------------------------------------------------------------------

export interface CommunityDeps {
  /** Store comunitária; padrão: `getCommunityReportsStore()` (PostgreSQL ou memória local). */
  store?: () => CommunityReportsStore;
  /** Segredo HMAC; padrão: `resolveCommunitySecret()`. */
  secret?: () => string;
}

interface CommandContext {
  send(chat: number, text: string, reply_markup?: Keyboard): Promise<unknown>;
  now: () => Date;
  appBase?: string;
  community?: CommunityDeps;
}

const UNAVAILABLE = "Os relatos da comunidade estão indisponíveis no momento. Tente novamente mais tarde.";
const reportIdSchema = z.uuid();

const BANK_ALIASES: Record<string, string> = {
  livelo: "livelo",
  esfera: "esfera",
  c6: "c6_atomos",
  c6_atomos: "c6_atomos",
  atomos: "c6_atomos",
  átomos: "c6_atomos",
  itau: "itau",
  itaú: "itau",
};

export function createCommunityCommands({ send, now, appBase, community = {} }: CommandContext) {
  const resolveStore = community.store ?? (() => getCommunityReportsStore());
  const resolveSecret = community.secret ?? (() => resolveCommunitySecret());
  const reportHits = new Map<number, number[]>();
  const REPORT_WINDOW_MS = 10 * 60_000;
  const MAX_REPORTS_PER_WINDOW = 5;

  function allowReport(chat: number, current: Date): boolean {
    const cutoff = current.getTime() - REPORT_WINDOW_MS;
    const recent = (reportHits.get(chat) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= MAX_REPORTS_PER_WINDOW) {
      reportHits.set(chat, recent);
      return false;
    }
    recent.push(current.getTime());
    if (reportHits.size >= 10_000 && !reportHits.has(chat)) reportHits.clear();
    reportHits.set(chat, recent);
    return true;
  }

  async function report(chat: number, args: string) {
    const current = now();
    const parsed = parseViCommand(args, current);
    if (!parsed.ok) {
      await send(chat, parsed.reason === "sensitive"
        ? "Por segurança, não envie CPF, e-mail, links, senhas ou números de documento. Use só os dados do voo.\n\n" + VI_GUIDE
        : guideFor(parsed));
      return;
    }
    if (!allowReport(chat, current)) {
      await send(chat, "Limite de relatos atingido (5 a cada 10 minutos). Aguarde um pouco antes de enviar outro.");
      return;
    }
    let result: Awaited<ReturnType<typeof submitCommunityReport>>;
    try {
      result = await submitCommunityReport(parsed.input, {
        store: resolveStore(),
        // O chat só entra no HMAC rotacionável em memória; nunca é persistido em claro.
        clientFingerprint: `telegram:${chat}`,
        secret: resolveSecret(),
        now: current,
      });
    } catch (error) {
      if (error instanceof CommunityReportRejected) {
        await send(chat, "Relato não registrado: " + error.issues.map((issue) => issue.messagePtBr).join(" ") + "\n\n" + VI_GUIDE);
        return;
      }
      if (!(error instanceof CommunityReportsUnavailable)) console.error("Falha ao registrar relato comunitário.");
      await send(chat, UNAVAILABLE);
      return;
    }
    const r = result.report;
    const programName = getAwardProgramMeta(r.program)?.name ?? r.program;
    const taxes = r.taxesBrl === null ? "taxas não informadas" : brl(r.taxesBrl);
    await send(chat, [
      result.deduplicated ? "Relato atualizado (substituiu o seu anterior para este voo)." : "Relato registrado. Obrigado!",
      "",
      `${r.origin} → ${r.destination} · ${brDate(r.departDate)} · ${CABIN_LABEL[r.cabin]}`,
      `${programName} · ${r.miles.toLocaleString("pt-BR")} milhas + ${taxes}`,
      `Expira automaticamente em ${communityTtlHours(r.cabin)}h. Relato anônimo, sem assento garantido.`,
      "",
      `ID: ${r.id}`,
      `Recibo: ${result.receiptToken}`,
      "",
      "Guarde o recibo. Para apagar agora (LGPD):",
      `/apagar_relato ${r.id} ${result.receiptToken}`,
    ].join("\n"));
  }

  async function erase(chat: number, args: string) {
    const [id, receipt, extra] = args.trim().split(/\s+/);
    if (!id || !receipt || extra !== undefined || !reportIdSchema.safeParse(id).success || !RECEIPT_TOKEN_PATTERN.test(receipt)) {
      await send(chat, "Use: /apagar_relato <id> <recibo> (os dois aparecem na confirmação do /vi).");
      return;
    }
    let outcome: Awaited<ReturnType<typeof deleteCommunityReport>>;
    try {
      outcome = await deleteCommunityReport(id, receipt, resolveStore());
    } catch (error) {
      if (!(error instanceof CommunityReportsUnavailable)) console.error("Falha ao apagar relato comunitário.");
      await send(chat, UNAVAILABLE);
      return;
    }
    await send(chat, outcome === "deleted"
      ? "Relato apagado imediatamente. Ele já não entra em nenhuma agregação da comunidade."
      : "Não encontrei relato com esse ID e recibo. Ele pode ter expirado, já ter sido removido ou o recibo está incorreto.");
  }

  async function promos(chat: number, args: string) {
    const raw = args.trim().toLowerCase();
    const bank = raw ? BANK_ALIASES[raw] : undefined;
    if (raw && !bank) {
      await send(chat, "Banco não reconhecido. Use /promos livelo, /promos esfera, /promos c6 ou /promos itau (ou só /promos).");
      return;
    }
    const result = listTransferPromos(bank ? { bank } : {}, now());
    const lines: string[] = [];
    if (result.activePromos.length) {
      lines.push("Campanhas bonificadas ativas (verificadas):", "");
      for (const promo of result.activePromos) {
        const club = promo.clubBonusPct !== undefined ? ` (clube: +${promo.clubBonusPct}%)` : "";
        lines.push(`• ${promo.bankName} → ${promo.programName}: +${promo.bonusPct}%${club} até ${brDate(promo.endsAt.slice(0, 10))}`);
      }
    } else {
      lines.push("Não há campanha bonificada ativa verificada no momento" + (bank ? " para esse banco." : "."));
    }
    if (result.historicalBenchmarks.length) {
      lines.push("", "Faixas históricas (referência, não campanha ativa):");
      for (const item of result.historicalBenchmarks) {
        lines.push(`• ${item.bankName} → ${item.programName}: ${item.minBonusPct}–${item.maxBonusPct}%`);
      }
    }
    lines.push("", result.disclaimerPtBr);
    const url = appBase ? httpsUrl(new URL("/promocoes", appBase).href) : undefined;
    await send(chat, lines.join("\n"), url ? { inline_keyboard: [[{ text: "Ver promoções no site", style: "success", url }]] } : undefined);
  }

  async function eraseAllForChat(chat: number) {
    reportHits.delete(chat);
    try {
      await deleteCommunityReportsForClient(`telegram:${chat}`, resolveSecret(), resolveStore(), now());
    } catch {
      // Melhor esforço: não bloqueia `/esquecer` se a store comunitária estiver indisponível.
    }
  }

  return { report, erase, eraseAllForChat, promos };
}

