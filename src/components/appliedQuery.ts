// Consulta aplicada × formulário em edição (Busca e Férias).
//
// O formulário muda a cada tecla; a consulta aplicada é a que a tela mostra (URL, título, resultados).
// Toda chamada assíncrona leva junto a consulta que a disparou e só mexe na tela se essa consulta
// ainda for a aplicada: uma resposta antiga nunca cobre a atual, nem quando a mais nova volta primeiro.
// Abortar o fetch não cancelaria o trabalho já pedido ao fornecedor; descartar a resposta é o que
// garante a tela certa. Sem React: o mesmo portão serve aos dois clientes e aos testes.

export interface AppliedQuery<P> {
  /** Ordem de aplicação nesta tela (informativo; a comparação é pela própria consulta). */
  readonly id: number;
  /** Parâmetros como estavam quando a consulta foi aplicada. */
  readonly params: P;
  /** Query string enviada à API para estes parâmetros. */
  readonly qs: string;
}

/** Resultado de uma espera: só `current` e `failed` podem tocar a tela. */
export type Settled<T> =
  | { readonly status: "current"; readonly value: T }
  | { readonly status: "failed"; readonly error: unknown }
  | { readonly status: "stale" };

export interface QueryGate<P> {
  /** Aplica uma nova consulta; tudo o que estava em voo para as anteriores passa a ser descartado. */
  apply(params: P, qs: string): AppliedQuery<P>;
  /** A consulta aplicada mais recente, ou null antes da primeira. */
  current(): AppliedQuery<P> | null;
  /** "Esta resposta ainda vale?": true só para a consulta aplicada mais recente. */
  isCurrent(query: AppliedQuery<P> | null | undefined): boolean;
  /** Espera `work` e entrega valor ou erro apenas se `query` ainda for a aplicada; senão `stale`. */
  settle<T>(query: AppliedQuery<P>, work: Promise<T>): Promise<Settled<T>>;
}

export function createQueryGate<P>(): QueryGate<P> {
  let current: AppliedQuery<P> | null = null;
  let lastId = 0;
  const isCurrent = (query: AppliedQuery<P> | null | undefined) => query != null && query === current;
  return {
    apply(params, qs) {
      lastId += 1;
      current = { id: lastId, params, qs };
      return current;
    },
    current: () => current,
    isCurrent,
    async settle<T>(query: AppliedQuery<P>, work: Promise<T>): Promise<Settled<T>> {
      try {
        const value = await work;
        return isCurrent(query) ? { status: "current", value } : { status: "stale" };
      } catch (error) {
        return isCurrent(query) ? { status: "failed", error } : { status: "stale" };
      }
    },
  };
}
