// A conversa do assistente rola junto com a página (sem rolagem própria).
// A página só acompanha a última fala quando a pergunta sai e quando a resposta
// dela chega; atualizar os preços da mesma resposta não puxa a página de novo.

/** Muda a cada pergunta nova e quando a resposta dela chega; null sem conversa. */
export function chatTurnKey(messages: ReadonlyArray<{ id: number; pending?: boolean }>): string | null {
  const last = messages[messages.length - 1];
  if (!last) return null;
  return `${last.id}:${last.pending ? "asking" : "answered"}`;
}

/**
 * Chips iniciais determinísticos para SSR/hidratação sem mismatch.
 * Combinam milhas, busca por mês mais barato e alcance doméstico + internacional, sem repetir destinos.
 */
export const DEFAULT_ASSISTANT_EXAMPLES = [
  "Milhas pra Lisboa em dezembro",
  "Mês mais barato pra Orlando",
  "Recife em novembro até R$ 900",
] as const;

export const ASSISTANT_EXAMPLE_POOLS = {
  milesIntl: [
    "Milhas pra Lisboa em dezembro",
    "Milhas pra Paris em outubro",
    "Milhas pra Madri em novembro",
    "Milhas pra Roma em maio",
    "Milhas pra Londres em setembro",
    "Milhas pra Tóquio em abril",
  ],
  cheapestIntl: [
    "Mês mais barato pra Orlando",
    "Mês mais barato pra Miami",
    "Mês mais barato pra Nova York",
    "Mês mais barato pra Buenos Aires",
    "Mês mais barato pra Santiago",
    "Mês mais barato pra Cancún",
  ],
  domesticBudget: [
    "Recife em novembro até R$ 900",
    "Salvador na Páscoa até R$ 850",
    "Maceió em outubro até R$ 950",
    "Fortaleza em maio até R$ 900",
    "Porto Seguro em setembro até R$ 850",
    "Florianópolis em agosto até R$ 750",
  ],
} as const;

function pickOne<T>(items: readonly T[], rng: () => number): T {
  const raw = rng();
  const safe = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  return items[Math.floor(safe * items.length)];
}

/** Sorteia 3 chips variados (1 milhas internacional, 1 mês mais barato internacional, 1 doméstico/feriado). */
export function pickAssistantExamples(rng: () => number = Math.random): [string, string, string] {
  return [
    pickOne(ASSISTANT_EXAMPLE_POOLS.milesIntl, rng),
    pickOne(ASSISTANT_EXAMPLE_POOLS.cheapestIntl, rng),
    pickOne(ASSISTANT_EXAMPLE_POOLS.domesticBudget, rng),
  ];
}

export interface AssistantInlineChoices {
  originOptions: { code: string; label: string }[];
  tripTypeOptions: { label: string; prompt: string }[];
}

const QUICK_ORIGIN_CHOICES: { code: string; label: string }[] = [
  { code: "GRU", label: "São Paulo (GRU)" },
  { code: "GIG", label: "Rio de Janeiro (GIG)" },
  { code: "BSB", label: "Brasília (BSB)" },
  { code: "CNF", label: "Belo Horizonte (CNF)" },
  { code: "FLN", label: "Florianópolis (FLN)" },
  { code: "CWB", label: "Curitiba (CWB)" },
];

const QUICK_ROUND_TRIP_CHOICES: { label: string; prompt: string }[] = [
  { label: "Ida e volta (7 dias)", prompt: "ida e volta por 7 dias" },
  { label: "Ida e volta (10 dias)", prompt: "ida e volta por 10 dias" },
];

/**
 * Quando origem ou tipo de viagem (só ida × ida e volta) forem decisivos, devolve
 * escolhas clicáveis para renderizar direto dentro da resposta do assistente.
 */
export function assistantInlineChoices(p: {
  parsed: {
    origin: { code: string } | null;
    destination: { code: string } | null;
    returnDate: string | null;
    tripType: "ida" | "ida_e_volta" | null;
    missing: readonly string[];
  };
  hasQuestion: boolean;
  hasQuestionOptions: boolean;
}): AssistantInlineChoices {
  const needsOrigin = (p.parsed.missing.includes("origem") || !p.parsed.origin) && p.hasQuestion && !p.hasQuestionOptions;
  if (needsOrigin) {
    return { originOptions: QUICK_ORIGIN_CHOICES, tripTypeOptions: [] };
  }
  const assumedOneWay =
    !p.hasQuestion &&
    p.parsed.destination !== null &&
    p.parsed.returnDate === null &&
    p.parsed.tripType !== "ida_e_volta";
  return {
    originOptions: [],
    tripTypeOptions: assumedOneWay ? QUICK_ROUND_TRIP_CHOICES : [],
  };
}
