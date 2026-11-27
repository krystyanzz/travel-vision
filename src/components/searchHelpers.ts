/** Abas "Melhor / Mais barato / Mais rápido" só ajudam quando levam a voos diferentes. */
export function shouldShowSortTabs(leaders: ReadonlyArray<{ id: string } | undefined>): boolean {
  const ids = new Set<string>();
  for (const trip of leaders) if (trip) ids.add(trip.id);
  return ids.size > 1;
}
