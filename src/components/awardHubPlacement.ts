import type { AssistantAwardOption } from "@/core/assistant/reply";

/**
 * De onde sai cada opção: no cabeçalho só quando TODAS saem do mesmo hub; com origens misturadas (observação da
 * própria origem + tabela do hub), o marcador vai em cada linha.
 */
export function awardHubPlacement(options: Pick<AssistantAwardOption, "viaHub">[]): { headerHub: string | null; perRow: boolean } {
  const hubs = new Set(options.map((o) => o.viaHub ?? null));
  const only = hubs.size === 1 ? [...hubs][0] : null;
  if (only) return { headerHub: only, perRow: false };
  return { headerHub: null, perRow: options.some((o) => o.viaHub) };
}
