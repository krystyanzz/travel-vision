/** Abas "Melhor / Mais barato / Mais rápido" só ajudam quando levam a voos diferentes. */
export function shouldShowSortTabs(leaders: ReadonlyArray<{ id: string } | undefined>): boolean {
  const ids = new Set<string>();
  for (const trip of leaders) if (trip) ids.add(trip.id);
  return ids.size > 1;
}

/** Decide se a página de busca deve disparar automaticamente a confirmação sob demanda nas fontes. */
export function shouldAutoConfirmTariff(p: { onDemand: boolean; alreadyTried: boolean }): boolean {
  return p.onDemand && !p.alreadyTried;
}

/** True enquanto a confirmação automática está em andamento e ainda não há opções na tela (evita falso vazio). */
export function isConfirmingTariff(p: { tripsCount: number; refreshingRunning: boolean }): boolean {
  return p.tripsCount === 0 && p.refreshingRunning;
}
