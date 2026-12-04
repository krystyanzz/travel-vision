import { airportSummary } from "./airportSummary";

export interface MobileHomeParsedPreview {
  originCode: string | null;
  originCity: string | null;
  destCode: string;
  destCity: string;
  whenLabel: string;
  paymentLabel: string;
  capLabel: string;
  matched: boolean;
}

const CITY_HINTS: { terms: string[]; code: string; city: string }[] = [
  { terms: ["lisboa", "lisbon", "portugal", "lis"], code: "LIS", city: "Lisboa" },
  { terms: ["orlando", "disney", "mco"], code: "MCO", city: "Orlando" },
  { terms: ["recife", "rec"], code: "REC", city: "Recife" },
  { terms: ["miami", "mia"], code: "MIA", city: "Miami" },
  { terms: ["madrid", "madri", "mad"], code: "MAD", city: "Madri" },
  { terms: ["paris", "cdg"], code: "CDG", city: "Paris" },
  { terms: ["londres", "london", "lhr", "lon"], code: "LHR", city: "Londres" },
  { terms: ["roma", "rome", "fco"], code: "FCO", city: "Roma" },
  { terms: ["buenos aires", "eze", "aep"], code: "EZE", city: "Buenos Aires" },
  { terms: ["santiago", "chile", "scl"], code: "SCL", city: "Santiago" },
  { terms: ["nova york", "new york", "nyc", "jfk"], code: "JFK", city: "Nova York" },
  { terms: ["salvador", "ssa"], code: "SSA", city: "Salvador" },
  { terms: ["fortaleza", "for"], code: "FOR", city: "Fortaleza" },
  { terms: ["rio de janeiro", "rio", "gig", "sdu"], code: "GIG", city: "Rio de Janeiro" },
  { terms: ["florianopolis", "floripa", "fln"], code: "FLN", city: "Florianópolis" },
  { terms: ["porto alegre", "poa"], code: "POA", city: "Porto Alegre" },
  { terms: ["curitiba", "cwb"], code: "CWB", city: "Curitiba" },
  { terms: ["europa"], code: "EUR", city: "Europa" },
];

const MONTHS: { key: string; label: string }[] = [
  { key: "janeiro", label: "Janeiro" },
  { key: "fevereiro", label: "Fevereiro" },
  { key: "marco", label: "Março" },
  { key: "abril", label: "Abril" },
  { key: "maio", label: "Maio" },
  { key: "junho", label: "Junho" },
  { key: "julho", label: "Julho" },
  { key: "agosto", label: "Agosto" },
  { key: "setembro", label: "Setembro" },
  { key: "outubro", label: "Outubro" },
  { key: "novembro", label: "Novembro" },
  { key: "dezembro", label: "Dezembro" },
];

function normalize(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findDestination(normText: string, rawText: string): { code: string; city: string } | null {
  for (const hint of CITY_HINTS) {
    for (const term of hint.terms) {
      const rx = new RegExp(`\\b${escapeRegExp(term)}\\b`, "i");
      if (rx.test(normText)) return { code: hint.code, city: hint.city };
    }
  }
  const iataMatches = rawText.match(/\b[A-Z]{3}\b/g);
  if (iataMatches) {
    for (let i = iataMatches.length - 1; i >= 0; i--) {
      const code = iataMatches[i];
      const info = airportSummary(code);
      if (info) return { code, city: info.city };
    }
  }
  return null;
}

/**
 * Pré-visualização determinística e ultraleve (sem importar airportsDb no cliente)
 * para o cartão de embarque ao vivo "A gente entendeu assim" da Home mobile.
 * Ao clicar em Buscar, o pedido vai para o parser completo no servidor (/api/assistente).
 */
export function previewMobileHomeQuery(raw: string, rememberedOrigin: string | null = null): MobileHomeParsedPreview {
  const trimmed = raw.trim();
  const norm = normalize(trimmed);
  const originInfo = rememberedOrigin ? airportSummary(rememberedOrigin) : undefined;
  const originCode = rememberedOrigin || null;
  const originCity = originInfo?.city ?? null;

  const dest = findDestination(norm, trimmed);
  const matched = dest !== null;
  const destCode = dest?.code ?? "LIS";
  const destCity = dest?.city ?? "Lisboa";

  // Quando / flexibilidade
  const monthMatch = MONTHS.find((m) => new RegExp(`\\b${m.key}\\b`).test(norm));
  let whenLabel = "Melhores datas";
  if (norm.includes("mes mais barato") || norm.includes("mais barato")) {
    whenLabel = "Mês mais barato";
  } else if (monthMatch) {
    whenLabel = monthMatch.label;
  } else if (norm.includes("ferias")) {
    whenLabel = "Janela flexível";
  } else if (norm.includes("pascoa")) {
    whenLabel = "Páscoa";
  } else if (norm.includes("natal")) {
    whenLabel = "Natal";
  }

  // Modalidade + teto
  const brlMatch = trimmed.match(/r\$\s*([\d.\s]+)/i);
  const milesCapMatch = norm.match(/(?:ate\s*)?(\d+(?:[.,]\d+)?)\s*(k|mil)\s*(?:milhas|pontos)?\b/);
  const wantsMiles = /\b(milhas|pontos|executiva|business|resgate)\b/.test(norm);
  const wantsCash = brlMatch !== null || /\b(reais|dinheiro)\b/.test(norm);

  let paymentLabel = "Dinheiro e milhas";
  if (wantsMiles && !wantsCash) paymentLabel = "Milhas";
  else if (wantsCash && !wantsMiles) paymentLabel = "Dinheiro";

  let capLabel = "Sem teto";
  if (brlMatch) {
    const cleanNum = brlMatch[1].replace(/[^\d]/g, "");
    if (cleanNum) {
      capLabel = `Até R$ ${Number(cleanNum).toLocaleString("pt-BR")}`;
    }
  } else if (milesCapMatch) {
    const n = Number(milesCapMatch[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0) {
      capLabel = `Até ${n} mil milhas`;
    }
  } else if (/\bexecutiva\b|\bbusiness\b/.test(norm)) {
    capLabel = "Cabine Executiva";
  } else if (norm.includes("mes mais barato")) {
    capLabel = "Menor tarifa real";
  }

  return {
    originCode,
    originCity,
    destCode,
    destCity,
    whenLabel,
    paymentLabel,
    capLabel,
    matched,
  };
}
