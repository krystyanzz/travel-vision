export const PROGRAM_CPM_BENCHMARKS = {
  smiles: 17.5, azul_fidelidade: 19, latam_pass: 26, avios: 55, aeroplan: 65,
  tap: 42, flyingblue: 58, aadvantage: 70, united: 60, lifemiles: 60,
} as const;

const aliases: Record<string, keyof typeof PROGRAM_CPM_BENCHMARKS> = {
  iberia: "avios", ba: "avios", british_airways: "avios", qatar: "avios", qatar_avios: "avios",
  aerlingus: "avios", flying_blue: "flyingblue", azul: "azul_fidelidade", latam: "latam_pass",
};

export function benchmarkForProgram(program: string): number {
  const normalized = program.toLowerCase().trim();
  const key = Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized;
  return Object.hasOwn(PROGRAM_CPM_BENCHMARKS, key)
    ? PROGRAM_CPM_BENCHMARKS[key as keyof typeof PROGRAM_CPM_BENCHMARKS] : 25;
}
