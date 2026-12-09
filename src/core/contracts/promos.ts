import { z } from "zod";
import { httpsUrlSchema, milesSchema, programSchema, timestampSchema } from "./fares";

const officialDomains: Readonly<Record<string, readonly string[]>> = {
  livelo: ["livelo.com.br"], esfera: ["esfera.com.vc"], c6_atomos: ["c6bank.com.br"], itau: ["itau.com.br"],
  smiles: ["smiles.com.br"], latam_pass: ["latam.com"], azul_fidelidade: ["voeazul.com.br"],
  tap: ["flytap.com"], avios: ["iberia.com", "britishairways.com"], flyingblue: ["flyingblue.com"],
};

function officialSource(sourceUrl: string, bank: string, program: string) {
  if (!URL.canParse(sourceUrl)) return false;
  const url = new URL(sourceUrl);
  const domains = [bank, program].flatMap(id => Object.hasOwn(officialDomains, id) ? officialDomains[id] : []);
  return !url.username && !url.password && domains.some(domain =>
    url.hostname === domain || url.hostname.endsWith("." + domain));
}

const transferPair = z.object({
  bankId: programSchema, bankName: z.string().min(1),
  programId: programSchema, programName: z.string().min(1),
  baseRatio: z.number().positive(), baseRatioLabel: z.string().min(1),
});

export const transferBonusPromoSchema = transferPair.extend({
  id: z.string().min(1),
  bonusPct: z.number().nonnegative(),
  clubBonusPct: z.number().nonnegative().optional(),
  effectiveMilesPerPoint: z.number().positive(),
  startsAt: timestampSchema, endsAt: timestampSchema,
  status: z.enum(["active", "upcoming", "expired"]),
  sourceUrl: httpsUrlSchema, verifiedAt: timestampSchema,
  minPoints: milesSchema.optional(), note: z.string().min(1).optional(),
}).refine(p => Date.parse(p.startsAt) <= Date.parse(p.endsAt), { path: ["endsAt"] })
  .refine(p => officialSource(p.sourceUrl, p.bankId, p.programId), { path: ["sourceUrl"] });

export const historicalBonusLabel = "Referência histórica, não campanha ativa" as const;
export const transferBonusBenchmarkSchema = transferPair.extend({
  kind: z.literal("historical"), labelPtBr: z.literal(historicalBonusLabel),
  minBonusPct: z.number().nonnegative(), maxBonusPct: z.number().nonnegative(),
  note: z.string().optional(), historicalSourceUrl: httpsUrlSchema.optional(),
}).refine(b => b.minBonusPct <= b.maxBonusPct);

export const transferPromosQuerySchema = z.object({
  bank: programSchema.optional(), program: programSchema.optional(),
  includeBenchmarks: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
});

export type TransferBonusPromo = z.infer<typeof transferBonusPromoSchema>;
export type TransferBonusBenchmark = z.infer<typeof transferBonusBenchmarkSchema>;
export type TransferPromosQuery = Partial<z.output<typeof transferPromosQuerySchema>>;
