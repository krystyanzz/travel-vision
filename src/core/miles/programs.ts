// Programas de fidelidade e caminhos de transferência curados a partir de páginas oficiais.
// Paridades padrão (sem campanhas bonificadas); lotes mínimos e regras de clube podem mudar
// sem aviso prévio — o viajante deve sempre confirmar no app do banco antes de transferir.

export type ProgramKind = "aereo" | "banco";

export interface Program {
  id: string;
  name: string;
  kind: ProgramKind;
}

export const PROGRAMS: Program[] = [
  { id: "latam_pass", name: "LATAM Pass", kind: "aereo" },
  { id: "smiles", name: "Smiles", kind: "aereo" },
  { id: "azul_fidelidade", name: "Azul Fidelidade", kind: "aereo" },
  { id: "tap", name: "TAP Miles&Go", kind: "aereo" },
  { id: "avios", name: "Iberia / British (Avios)", kind: "aereo" },
  { id: "flyingblue", name: "Air France-KLM Flying Blue", kind: "aereo" },
  { id: "livelo", name: "Livelo", kind: "banco" },
  { id: "esfera", name: "Esfera", kind: "banco" },
  { id: "c6_atomos", name: "C6 Átomos", kind: "banco" },
  { id: "itau", name: "Itaú (Pontos)", kind: "banco" },
];

export interface TransferRoute {
  from: string;
  to: string;
  /** Milhas recebidas por ponto transferido, sem bônus (ex.: 1 para 1:1; 0.5 para 2:1). */
  ratio: number;
  /** Rótulo legível da paridade padrão (ex.: "1:1", "2:1", "3,5:1"). */
  ratioLabel: string;
  /** Lote mínimo típico de transferência, quando documentado. */
  minPoints?: number;
  /** Observação curta quando há nuance (ex.: clube ou variação por cartão). */
  note?: string;
  verified: boolean;
  /** Página oficial de referência onde o usuário pode conferir as regras vigentes. */
  sourceUrl: string;
  /** Data da última revisão curada (AAAA-MM-DD). */
  verifiedAt: string;
}

const REVIEWED = "2026-11-30";
const LIVELO_URL = "https://www.livelo.com.br";
const ESFERA_URL = "https://www.esfera.com.vc";
const C6_URL = "https://www.c6bank.com.br/atomos/";
const ITAU_URL = "https://www.itau.com.br/cartoes/";

export const TRANSFER_ROUTES: TransferRoute[] = [
  // Livelo (parceria direta com TAP Miles&Go foi encerrada; não incluir)
  {
    from: "livelo",
    to: "smiles",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 10_000,
    verified: true,
    sourceUrl: LIVELO_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "livelo",
    to: "latam_pass",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 12_000,
    verified: true,
    sourceUrl: LIVELO_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "livelo",
    to: "azul_fidelidade",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 1_000,
    verified: true,
    sourceUrl: LIVELO_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "livelo",
    to: "avios",
    ratio: 1 / 3.5,
    ratioLabel: "3,5:1",
    note: "Iberia Club e British Airways Club (Avios).",
    verified: true,
    sourceUrl: LIVELO_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "livelo",
    to: "flyingblue",
    ratio: 1 / 3.5,
    ratioLabel: "3,5:1",
    verified: true,
    sourceUrl: LIVELO_URL,
    verifiedAt: REVIEWED,
  },

  // Esfera (Santander)
  {
    from: "esfera",
    to: "smiles",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 30_000,
    verified: true,
    sourceUrl: ESFERA_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "esfera",
    to: "latam_pass",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 30_000,
    verified: true,
    sourceUrl: ESFERA_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "esfera",
    to: "azul_fidelidade",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 30_000,
    verified: true,
    sourceUrl: ESFERA_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "esfera",
    to: "avios",
    ratio: 0.5,
    ratioLabel: "2:1",
    minPoints: 15_000,
    note: "Iberia Club (Avios), transferível 1:1 para British Airways e Qatar.",
    verified: true,
    sourceUrl: ESFERA_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "esfera",
    to: "tap",
    ratio: 1 / 2.7,
    ratioLabel: "2,7:1",
    minPoints: 30_000,
    note: "Padrão 2,7:1; assinantes Clube Esfera podem ter 2,2:1.",
    verified: true,
    sourceUrl: ESFERA_URL,
    verifiedAt: REVIEWED,
  },

  // C6 Átomos
  {
    from: "c6_atomos",
    to: "smiles",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 1_000,
    verified: true,
    sourceUrl: C6_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "c6_atomos",
    to: "latam_pass",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 100,
    verified: true,
    sourceUrl: C6_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "c6_atomos",
    to: "azul_fidelidade",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 100,
    verified: true,
    sourceUrl: C6_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "c6_atomos",
    to: "tap",
    ratio: 1,
    ratioLabel: "1:1",
    minPoints: 50_000,
    verified: true,
    sourceUrl: C6_URL,
    verifiedAt: REVIEWED,
  },

  // Itaú (Pontos)
  {
    from: "itau",
    to: "smiles",
    ratio: 1,
    ratioLabel: "1:1",
    note: "Conferir lote mínimo e elegibilidade do cartão no app Itaú.",
    verified: true,
    sourceUrl: ITAU_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "itau",
    to: "latam_pass",
    ratio: 1,
    ratioLabel: "1:1",
    note: "Conferir lote mínimo e elegibilidade do cartão no app Itaú.",
    verified: true,
    sourceUrl: ITAU_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "itau",
    to: "azul_fidelidade",
    ratio: 1,
    ratioLabel: "1:1",
    note: "Conferir lote mínimo e elegibilidade do cartão no app Itaú.",
    verified: true,
    sourceUrl: ITAU_URL,
    verifiedAt: REVIEWED,
  },
  {
    from: "itau",
    to: "tap",
    ratio: 1,
    ratioLabel: "1:1",
    note: "Paridade varia conforme a categoria do cartão; conferir no app Itaú.",
    verified: false,
    sourceUrl: ITAU_URL,
    verifiedAt: REVIEWED,
  },
];

export function programName(id: string): string {
  return PROGRAMS.find((p) => p.id === id)?.name ?? id;
}

export function routesTo(programId: string): TransferRoute[] {
  return TRANSFER_ROUTES.filter((r) => r.to === programId);
}

export function routesFrom(programId: string): TransferRoute[] {
  return TRANSFER_ROUTES.filter((r) => r.from === programId);
}
