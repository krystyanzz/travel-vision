// Catálogo de referência de "sweet spots" e tabelas fixas acessíveis a partir do Brasil.
//
// ATENÇÃO — DADO DE REFERÊNCIA, NÃO É DISPONIBILIDADE AO VIVO:
// - Nunca é gravado em `fare_snapshots`, nunca vira linha da tabela de ofertas e nunca é apresentado
//   como assento disponível. A UI diferencia tabela de referência e portal do programa.
// - As faixas são valores típicos de um trecho só de ida por passageiro, revisados em `lastReviewed`,
//   e mudam sem aviso (tabelas dinâmicas, períodos peak/off-peak, promoções). Confira sempre a fonte oficial.
// - Paridades de transferência são as padrão sem bônus; `ratio: null` significa "conferir no app do banco".

import type { Cabin } from "../contracts";
import { round2 } from "../cpm/engine";
import { benchmarkForProgram } from "../cpm/benchmarks";

export type SweetSpotRegion = "europa" | "eua" | "america_do_sul" | "oriente_medio";
export type SweetSpotPricing = "fixed_chart" | "distance_chart" | "dynamic";

export interface TransferPathBr {
  /** Programa de pontos de banco/cartão no Brasil. */
  from: "livelo" | "esfera" | "itau" | "c6_atomos";
  label: string;
  /** Paridade padrão sem bônus (`"1:1"`), ou `null` quando varia e deve ser conferida no app. */
  ratio: string | null;
}

export interface SweetSpot {
  id: string;
  kind: "reference_table";
  corridor: { origins: string[]; destinations: string[]; region: SweetSpotRegion; label: string };
  cabin: Cabin;
  /** Programa canônico (mesmos slugs do motor de CPM; Iberia e Qatar ficam no grupo `avios`). */
  programId: string;
  /** Emissor original quando difere do grupo canônico (ex.: `iberia`, `qatar`). */
  issuer?: string;
  programName: string;
  operatingAirlines: string[];
  typicalMilesFrom: number;
  typicalMilesTo: number;
  estimatedTaxesBrl: number;
  pricing: SweetSpotPricing;
  transferPartnersBr: TransferPathBr[];
  highlight: string;
  officialSourceUrl: string;
  lastReviewed: string;
}

const LIVELO: TransferPathBr = { from: "livelo", label: "Livelo", ratio: "1:1" };
const ESFERA: TransferPathBr = { from: "esfera", label: "Esfera", ratio: "1:1" };
const ITAU: TransferPathBr = { from: "itau", label: "Itaú", ratio: null };
const C6: TransferPathBr = { from: "c6_atomos", label: "C6 Átomos", ratio: "1:1" };
const withRatio = (path: TransferPathBr, ratio: string | null): TransferPathBr => ({ ...path, ratio });
const BR_GATEWAYS_TAP = ["GRU", "GIG", "BSB", "CNF", "SSA", "REC", "FOR", "NAT", "POA", "FLN", "BEL"];

export const SWEET_SPOTS: readonly SweetSpot[] = [
  {
    id: "iberia-gru-mad-business", kind: "reference_table",
    corridor: { origins: ["GRU"], destinations: ["MAD"], region: "europa", label: "São Paulo → Madri" },
    cabin: "business", programId: "avios", issuer: "iberia", programName: "Iberia Plus (Avios)", operatingAirlines: ["IB"],
    typicalMilesFrom: 42_500, typicalMilesTo: 68_000, estimatedTaxesBrl: 1_500, pricing: "distance_chart",
    transferPartnersBr: [withRatio(ESFERA, "2:1"), withRatio(LIVELO, "3,5:1")],
    highlight: "Tabela por distância com datas off-peak: um dos menores custos em Executiva direta Brasil–Europa. A Iberia cobra sobretaxa de combustível.",
    officialSourceUrl: "https://www.iberia.com/br/iberia-club/", lastReviewed: "2026-11",
  },
  {
    id: "qatar-gru-doh-business", kind: "reference_table",
    corridor: { origins: ["GRU"], destinations: ["DOH"], region: "oriente_medio", label: "São Paulo → Doha" },
    cabin: "business", programId: "avios", issuer: "qatar", programName: "Qatar Privilege Club (Avios)", operatingAirlines: ["QR"],
    typicalMilesFrom: 70_000, typicalMilesTo: 110_000, estimatedTaxesBrl: 1_300, pricing: "distance_chart",
    transferPartnersBr: [withRatio(ESFERA, "2:1"), withRatio(LIVELO, "3,5:1")],
    highlight: "Qsuites direto de Guarulhos. Avios podem ser combinados 1:1 entre Iberia Plus e Privilege Club antes da emissão.",
    officialSourceUrl: "https://www.qatarairways.com/pt-br/Privilege-Club.html", lastReviewed: "2026-11",
  },
  {
    id: "tap-brasil-lisboa-business", kind: "reference_table",
    corridor: { origins: BR_GATEWAYS_TAP, destinations: ["LIS", "OPO"], region: "europa", label: "Brasil → Lisboa/Porto" },
    cabin: "business", programId: "tap", programName: "TAP Miles&Go", operatingAirlines: ["TP"],
    typicalMilesFrom: 70_000, typicalMilesTo: 140_000, estimatedTaxesBrl: 1_100, pricing: "fixed_chart",
    transferPartnersBr: [C6, withRatio(ESFERA, "2,7:1"), ITAU],
    highlight: "Voos diretos de mais de dez capitais brasileiras e campanhas frequentes com desconto em milhas para Executiva.",
    officialSourceUrl: "https://www.flytap.com/pt-br/miles-and-go", lastReviewed: "2026-11",
  },
  {
    id: "tap-brasil-lisboa-economy", kind: "reference_table",
    corridor: { origins: BR_GATEWAYS_TAP, destinations: ["LIS", "OPO"], region: "europa", label: "Brasil → Lisboa/Porto" },
    cabin: "economy", programId: "tap", programName: "TAP Miles&Go", operatingAirlines: ["TP"],
    typicalMilesFrom: 22_000, typicalMilesTo: 60_000, estimatedTaxesBrl: 900, pricing: "fixed_chart",
    transferPartnersBr: [C6, withRatio(ESFERA, "2,7:1"), ITAU],
    highlight: "Econômica direta para Portugal; promoções de resgate derrubam o custo em milhas várias vezes por ano.",
    officialSourceUrl: "https://www.flytap.com/pt-br/miles-and-go", lastReviewed: "2026-11",
  },
  {
    id: "aeroplan-brasil-europa-business", kind: "reference_table",
    corridor: { origins: ["GRU", "GIG"], destinations: ["LIS", "FRA", "MUC", "ZRH", "IST"], region: "europa", label: "Brasil → Europa (Star Alliance)" },
    cabin: "business", programId: "aeroplan", programName: "Air Canada Aeroplan", operatingAirlines: ["TP", "LH", "LX", "TK"],
    typicalMilesFrom: 75_000, typicalMilesTo: 100_000, estimatedTaxesBrl: 700, pricing: "distance_chart",
    transferPartnersBr: [],
    highlight: "Tabela de parceiros por distância, sem tarifa dinâmica. Sem banco brasileiro parceiro: pontos via compra ou programas no exterior.",
    officialSourceUrl: "https://www.aircanada.com/aeroplan", lastReviewed: "2026-11",
  },
  {
    id: "aeroplan-brasil-eua-business", kind: "reference_table",
    corridor: { origins: ["GRU", "GIG"], destinations: ["IAH", "EWR", "ORD", "IAD"], region: "eua", label: "Brasil → EUA (United)" },
    cabin: "business", programId: "aeroplan", programName: "Air Canada Aeroplan", operatingAirlines: ["UA"],
    typicalMilesFrom: 60_000, typicalMilesTo: 87_500, estimatedTaxesBrl: 450, pricing: "distance_chart",
    transferPartnersBr: [],
    highlight: "Executiva United para Houston, Newark e Chicago pela tabela de parceiros, normalmente sem sobretaxa de combustível.",
    officialSourceUrl: "https://www.aircanada.com/aeroplan", lastReviewed: "2026-11",
  },
  {
    id: "aadvantage-brasil-eua-business", kind: "reference_table",
    corridor: { origins: ["GRU", "GIG"], destinations: ["MIA", "JFK", "DFW"], region: "eua", label: "Brasil → EUA (American)" },
    cabin: "business", programId: "aadvantage", programName: "American AAdvantage", operatingAirlines: ["AA"],
    typicalMilesFrom: 57_500, typicalMilesTo: 150_000, estimatedTaxesBrl: 300, pricing: "dynamic",
    transferPartnersBr: [],
    highlight: "Faixa saver a partir de 57,5 mil em datas com disponibilidade; fora dela o preço é dinâmico. Taxas baixas saindo do Brasil.",
    officialSourceUrl: "https://www.aa.com/aadvantage", lastReviewed: "2026-11",
  },
  {
    id: "lifemiles-brasil-europa-business", kind: "reference_table",
    corridor: { origins: ["GRU"], destinations: ["LIS", "FRA", "IST"], region: "europa", label: "São Paulo → Europa (Star Alliance)" },
    cabin: "business", programId: "lifemiles", programName: "Avianca LifeMiles", operatingAirlines: ["TP", "LH", "TK"],
    typicalMilesFrom: 63_000, typicalMilesTo: 90_000, estimatedTaxesBrl: 450, pricing: "fixed_chart",
    transferPartnersBr: [],
    highlight: "Tabela por zonas sem repasse de sobretaxa de combustível; LifeMiles costuma vender milhas com bônus.",
    officialSourceUrl: "https://www.lifemiles.com", lastReviewed: "2026-11",
  },
  {
    id: "flyingblue-brasil-europa-business", kind: "reference_table",
    corridor: { origins: ["GRU", "GIG"], destinations: ["CDG", "AMS"], region: "europa", label: "Brasil → Paris/Amsterdã" },
    cabin: "business", programId: "flyingblue", programName: "Air France-KLM Flying Blue", operatingAirlines: ["AF", "KL"],
    typicalMilesFrom: 72_000, typicalMilesTo: 200_000, estimatedTaxesBrl: 1_800, pricing: "dynamic",
    transferPartnersBr: [withRatio(LIVELO, "3,5:1")],
    highlight: "Preço dinâmico com Promo Rewards mensais de 25% a 50% de desconto em rotas selecionadas.",
    officialSourceUrl: "https://www.flyingblue.com/pt/spend/flights/promo-rewards", lastReviewed: "2026-11",
  },
  {
    id: "smiles-brasil-europa-business", kind: "reference_table",
    corridor: { origins: ["GRU", "GIG"], destinations: ["CDG", "AMS", "LIS", "MAD", "FCO"], region: "europa", label: "Brasil → Europa (parceiras Smiles)" },
    cabin: "business", programId: "smiles", programName: "Smiles", operatingAirlines: ["AF", "KL"],
    typicalMilesFrom: 150_000, typicalMilesTo: 350_000, estimatedTaxesBrl: 1_900, pricing: "dynamic",
    transferPartnersBr: [LIVELO, ESFERA, ITAU, C6],
    highlight: "Tabela dinâmica, mas as transferências bonificadas (até 100%) e o Clube Smiles reduzem muito o custo do milheiro.",
    officialSourceUrl: "https://www.smiles.com.br", lastReviewed: "2026-11",
  },
  {
    id: "smiles-america-do-sul-economy", kind: "reference_table",
    corridor: { origins: ["GRU", "GIG", "POA", "CWB", "BSB", "FLN"], destinations: ["EZE", "SCL", "MVD", "ASU", "LIM"], region: "america_do_sul", label: "Brasil → América do Sul" },
    cabin: "economy", programId: "smiles", programName: "Smiles", operatingAirlines: ["G3", "AR"],
    typicalMilesFrom: 10_000, typicalMilesTo: 35_000, estimatedTaxesBrl: 250, pricing: "dynamic",
    transferPartnersBr: [LIVELO, ESFERA, ITAU, C6],
    highlight: "Promoções relâmpago para Buenos Aires, Santiago e Montevidéu entre as mais baratas do mercado brasileiro.",
    officialSourceUrl: "https://www.smiles.com.br", lastReviewed: "2026-11",
  },
  {
    id: "latam-brasil-europa-business", kind: "reference_table",
    corridor: { origins: ["GRU"], destinations: ["LIS", "MAD", "FRA", "BCN", "MXP", "LHR"], region: "europa", label: "São Paulo → Europa (LATAM)" },
    cabin: "business", programId: "latam_pass", programName: "LATAM Pass", operatingAirlines: ["LA"],
    typicalMilesFrom: 180_000, typicalMilesTo: 450_000, estimatedTaxesBrl: 700, pricing: "dynamic",
    transferPartnersBr: [LIVELO, ESFERA, ITAU, C6],
    highlight: "Executiva direta da LATAM com taxas baixas; preço dinâmico, então monitore e use bônus de transferência.",
    officialSourceUrl: "https://latampass.latam.com/pt_br/", lastReviewed: "2026-11",
  },
  {
    id: "azul-viracopos-exterior-business", kind: "reference_table",
    corridor: { origins: ["VCP"], destinations: ["LIS", "FLL", "MCO"], region: "eua", label: "Campinas → Lisboa/Flórida" },
    cabin: "business", programId: "azul_fidelidade", programName: "Azul Fidelidade", operatingAirlines: ["AD"],
    typicalMilesFrom: 110_000, typicalMilesTo: 300_000, estimatedTaxesBrl: 600, pricing: "dynamic",
    transferPartnersBr: [LIVELO, ESFERA, ITAU, C6],
    highlight: "Azul Business direta de Viracopos; o Clube Azul e transferências bonificadas são o caminho para baixar o custo.",
    officialSourceUrl: "https://www.voeazul.com.br/br/pt/programa-fidelidade", lastReviewed: "2026-11",
  },
];

export interface SweetSpotFilters {
  origins?: string[];
  destinations?: string[];
  cabin?: Cabin | "";
  programs?: string[];
  maxMiles?: number | null;
}

export interface SweetSpotMatch {
  spot: SweetSpot;
  /** `direct`: sai de uma das origens pedidas; `positioning`: exige voo até o hub; `any`: sem origem filtrada. */
  originMatch: "direct" | "positioning" | "any";
}

const AVIOS_ISSUERS = new Set(["avios", "iberia", "qatar", "british_airways", "ba", "aerlingus", "qatar_avios"]);

function matchesProgram(spot: SweetSpot, programs: string[]) {
  return programs.some(program => {
    const slug = program.toLowerCase();
    if (AVIOS_ISSUERS.has(slug)) return spot.programId === "avios" && (slug === "avios" || spot.issuer === slug || !spot.issuer);
    return spot.programId === slug || spot.issuer === slug;
  });
}

/** Filtra as tabelas de referência pelos filtros da busca, com saídas diretas antes de opções com posicionamento. */
export function findSweetSpots(filters: SweetSpotFilters): SweetSpotMatch[] {
  const origins = filters.origins ?? [];
  const destinations = filters.destinations ?? [];
  const programs = filters.programs ?? [];
  const matches: SweetSpotMatch[] = [];
  for (const spot of SWEET_SPOTS) {
    if (filters.cabin && spot.cabin !== filters.cabin) continue;
    if (destinations.length && !spot.corridor.destinations.some(code => destinations.includes(code))) continue;
    if (programs.length && !matchesProgram(spot, programs)) continue;
    if (filters.maxMiles && spot.typicalMilesFrom > filters.maxMiles) continue;
    const originMatch = !origins.length ? "any" : spot.corridor.origins.some(code => origins.includes(code)) ? "direct" : "positioning";
    matches.push({ spot, originMatch });
  }
  const rank = { direct: 0, any: 1, positioning: 2 } as const;
  return matches.sort((a, b) => rank[a.originMatch] - rank[b.originMatch] || a.spot.typicalMilesFrom - b.spot.typicalMilesFrom);
}

export interface SweetSpotCostEstimate {
  cpmBrl: number;
  basis: "user" | "benchmark";
  fromBrl: number;
  toBrl: number;
}

/** Custo estimado em reais (milhas × milheiro + taxas) usando o milheiro do usuário ou o benchmark do programa. */
export function estimateSweetSpotCost(spot: SweetSpot, userCpmCostBrl: number | null | undefined): SweetSpotCostEstimate {
  const user = userCpmCostBrl != null && userCpmCostBrl > 0;
  const cpmBrl = user ? userCpmCostBrl : benchmarkForProgram(spot.issuer ?? spot.programId);
  return {
    cpmBrl, basis: user ? "user" : "benchmark",
    fromBrl: round2((spot.typicalMilesFrom / 1000) * cpmBrl + spot.estimatedTaxesBrl),
    toBrl: round2((spot.typicalMilesTo / 1000) * cpmBrl + spot.estimatedTaxesBrl),
  };
}
