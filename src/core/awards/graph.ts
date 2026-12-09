import type {
  AwardPricingModel,
  AwardProgramPartnersResponse,
  AwardTransferPath,
} from "../contracts";
import { benchmarkForProgram } from "../cpm/benchmarks";
import { PROGRAMS, TRANSFER_ROUTES, programName as bankOrProgramName } from "../miles/programs";
import {
  AIRLINE_NAMES,
  LOYALTY_PROGRAMS,
  REDEMPTION_PARTNERS,
  type LoyaltyProgram,
  type PartnerEvidence,
} from "../partners/data";

/**
 * Canonical program ID normalization bridging legacy partner IDs (`latampass`, `azul`, `iberia`)
 * with v2 contract IDs (`latam_pass`, `azul_fidelidade`, `avios`).
 */
const CANONICAL_PROGRAM_ALIASES: Record<string, string> = {
  latampass: "latam_pass",
  latam: "latam_pass",
  azul: "azul_fidelidade",
  tudoazul: "azul_fidelidade",
  iberia: "avios",
  ba: "avios",
  british_airways: "avios",
  qatar: "avios",
  qatar_avios: "avios",
  flying_blue: "flyingblue",
  aa: "aadvantage",
};

const LEGACY_PARTNER_ID: Record<string, string> = {
  latam_pass: "latampass",
  azul_fidelidade: "azul",
  avios: "iberia",
};

export function canonicalProgramId(id: string): string {
  const norm = id.trim().toLowerCase();
  return CANONICAL_PROGRAM_ALIASES[norm] ?? norm;
}

export interface AwardProgramMeta {
  id: string;
  name: string;
  ownerAirline: string | null;
  alliance: "Star Alliance" | "oneworld" | "SkyTeam" | null;
  pricingModel: AwardPricingModel;
  officialUrl: string;
  howToRedeem: string;
  partnersReviewed: boolean;
}

interface ExtraPartnerEdge {
  program: string;
  airline: string;
  evidence: PartnerEvidence;
  sourceUrl: string;
  checkedAt: string;
  note?: string;
}

const CHART_REVIEWED = "2026-12-09";
const TAP_STAR_URL = "https://www.flytap.com/pt-br/miles-and-go/usar-milhas/voos-parceiros";
const AVIOS_URL = "https://www.iberia.com/br/iberia-club/";
const AEROPLAN_URL = "https://www.aircanada.com/ca/en/aco/home/aeroplan/partners.html";
const AA_PARTNERS_URL = "https://www.aa.com/i18n/aadvantage-program/miles/partners/airline/airline-partners.jsp";
const FB_URL = "https://www.flyingblue.com/en/earn-spend/flights/rewards";

const EXTRA_PARTNER_EDGES: ExtraPartnerEdge[] = [
  // TAP Miles&Go (Star Alliance + TAP)
  ...["TP", "LH", "LX", "OS", "AC", "UA", "CM", "TK", "AV", "ET", "NH", "AD"].map((airline) => ({
    program: "tap",
    airline,
    evidence: "oficial" as const,
    sourceUrl: TAP_STAR_URL,
    checkedAt: CHART_REVIEWED,
  })),
  // Iberia / British Airways (Avios — oneworld + parceiros diretos)
  ...["IB", "BA", "QR", "AA", "AY", "JL", "CX", "QF", "RJ", "EI", "LA"].map((airline) => ({
    program: "avios",
    airline,
    evidence: "oficial" as const,
    sourceUrl: AVIOS_URL,
    checkedAt: CHART_REVIEWED,
  })),
  // Air Canada Aeroplan (Star Alliance + bilaterais relevantes ao Brasil)
  ...["AC", "TP", "LH", "LX", "OS", "UA", "CM", "TK", "AV", "ET", "NH", "AD", "G3", "EK", "EY"].map((airline) => ({
    program: "aeroplan",
    airline,
    evidence: "oficial" as const,
    sourceUrl: AEROPLAN_URL,
    checkedAt: CHART_REVIEWED,
  })),
  // American Airlines AAdvantage (oneworld + GOL)
  ...["AA", "BA", "IB", "QR", "JL", "CX", "QF", "AY", "RJ", "AS", "G3", "EY"].map((airline) => ({
    program: "aadvantage",
    airline,
    evidence: "oficial" as const,
    sourceUrl: AA_PARTNERS_URL,
    checkedAt: CHART_REVIEWED,
  })),
  // Air France-KLM Flying Blue (SkyTeam + GOL)
  ...["AF", "KL", "DL", "AM", "AR", "UX", "KQ", "G3"].map((airline) => ({
    program: "flyingblue",
    airline,
    evidence: "oficial" as const,
    sourceUrl: FB_URL,
    checkedAt: CHART_REVIEWED,
  })),
];

const PRICING_MODELS: Record<string, AwardPricingModel> = {
  avios: "chart_distance",
  aeroplan: "chart_distance",
  tap: "chart_zone",
  aadvantage: "chart_zone",
  smiles: "dynamic",
  latam_pass: "dynamic",
  azul_fidelidade: "dynamic",
  flyingblue: "dynamic",
  united: "dynamic",
  lifemiles: "chart_zone",
};

const PROGRAM_CATALOG: AwardProgramMeta[] = LOYALTY_PROGRAMS.map((legacy: LoyaltyProgram) => {
  const id = canonicalProgramId(legacy.id);
  const hasCuratedExtra = EXTRA_PARTNER_EDGES.some((edge) => edge.program === id);
  return {
    id,
    name: id === "avios" ? "Iberia / British (Avios)" : legacy.name,
    ownerAirline: legacy.ownerAirline,
    alliance: legacy.alliance,
    pricingModel: PRICING_MODELS[id] ?? "dynamic",
    officialUrl: legacy.officialPartnersUrl,
    howToRedeem: legacy.howToRedeem,
    partnersReviewed: legacy.partnersReviewed || hasCuratedExtra,
  };
});

export const DYNAMIC_PROGRAMS_BR = ["smiles", "latam_pass", "azul_fidelidade"] as const;

export function getAwardProgramMeta(programId: string): AwardProgramMeta | null {
  const canonical = canonicalProgramId(programId);
  return PROGRAM_CATALOG.find((item) => item.id === canonical) ?? null;
}

export function listAwardPrograms(): Array<
  AwardProgramMeta & { benchmarkCpmBrl: number; transferableFromBanks: string[] }
> {
  return PROGRAM_CATALOG.map((meta) => ({
    ...meta,
    benchmarkCpmBrl: benchmarkForProgram(meta.id),
    transferableFromBanks: TRANSFER_ROUTES.filter((r) => canonicalProgramId(r.to) === meta.id).map((r) => r.from),
  }));
}

export function computeTransferPathsForMiles(
  programId: string,
  milesNeeded: number,
  bankFilter?: string,
): AwardTransferPath[] {
  const canonical = canonicalProgramId(programId);
  const bankNorm = bankFilter?.trim().toLowerCase();
  return TRANSFER_ROUTES.filter((route) => {
    if (canonicalProgramId(route.to) !== canonical) return false;
    if (bankNorm && route.from !== bankNorm) return false;
    return true;
  })
    .map((route) => {
      const bank = PROGRAMS.find((p) => p.id === route.from);
      const rawPoints = Math.ceil(milesNeeded / route.ratio);
      const pointsRequired = Math.max(1, rawPoints);
      return {
        bankId: route.from,
        bankName: bank?.name ?? bankOrProgramName(route.from),
        ratio: route.ratio,
        ratioLabel: route.ratioLabel,
        pointsRequired,
        minPoints: route.minPoints ?? null,
        verified: route.verified,
        sourceUrl: route.sourceUrl,
        verifiedAt: route.verifiedAt,
        ...(route.note ? { note: route.note } : {}),
      };
    })
    .sort((a, b) => a.pointsRequired - b.pointsRequired);
}

export function getProgramPartnersGraph(
  programId: string,
  now: Date = new Date(),
): AwardProgramPartnersResponse | null {
  const meta = getAwardProgramMeta(programId);
  if (!meta) return null;

  const legacyId = LEGACY_PARTNER_ID[meta.id] ?? meta.id;
  const legacyEdges = REDEMPTION_PARTNERS.filter((p) => p.program === legacyId).map((p) => ({
    airline: p.airline,
    airlineName: AIRLINE_NAMES[p.airline] ?? p.airline,
    evidence: p.evidence,
    sourceUrl: p.source,
    checkedAt: p.checkedAt,
    ...(p.note ? { note: p.note } : {}),
  }));

  const extraEdges = EXTRA_PARTNER_EDGES.filter((p) => p.program === meta.id).map((p) => ({
    airline: p.airline,
    airlineName: AIRLINE_NAMES[p.airline] ?? p.airline,
    evidence: p.evidence,
    sourceUrl: p.sourceUrl,
    checkedAt: p.checkedAt,
    ...(p.note ? { note: p.note } : {}),
  }));

  // Deduplicate by airline, preferring legacy curated edges when present.
  const byAirline = new Map<string, (typeof legacyEdges)[number]>();
  for (const edge of [...extraEdges, ...legacyEdges]) {
    byAirline.set(edge.airline, edge);
  }
  const allEdges = [...byAirline.values()];

  const transferBanks = TRANSFER_ROUTES.filter((r) => canonicalProgramId(r.to) === meta.id).map((route) => ({
    bankId: route.from,
    bankName: bankOrProgramName(route.from),
    ratio: route.ratio,
    ratioLabel: route.ratioLabel,
    minPoints: route.minPoints ?? null,
    verified: route.verified,
    sourceUrl: route.sourceUrl,
    verifiedAt: route.verifiedAt,
    ...(route.note ? { note: route.note } : {}),
  }));

  return {
    version: "v2",
    program: {
      id: meta.id,
      name: meta.name,
      ownerAirline: meta.ownerAirline,
      alliance: meta.alliance,
      pricingModel: meta.pricingModel,
      benchmarkCpmBrl: benchmarkForProgram(meta.id),
      officialUrl: meta.officialUrl,
      howToRedeem: meta.howToRedeem,
      partnersReviewed: meta.partnersReviewed,
    },
    transferBanks,
    operatingPartners: allEdges
      .filter((e) => e.evidence !== "conflito")
      .sort((a, b) => a.airline.localeCompare(b.airline)),
    disputedPartners: allEdges
      .filter((e) => e.evidence === "conflito")
      .sort((a, b) => a.airline.localeCompare(b.airline)),
    generatedAt: now.toISOString(),
  };
}
