import type { QueryClient } from '@tanstack/react-query';

export type Move = { step: number; before: number | null };
type Order = { tickets?: { id: string; number?: number }[]; waves?: { tickets: string[] }[] };

/** The plan as it was read, with one step right before another one, or last. */
export function withStepMoved<T extends object>(order: T, { step, before }: Move): T {
  const { tickets = [], waves = [] } = order as Order;
  const moved = tickets.find(({ number }) => number === step);
  if (!moved) return order;
  const rest = tickets.filter((ticket) => ticket !== moved);
  const at = before === null ? rest.length : rest.findIndex(({ number }) => number === before);
  const next = at < 0 ? tickets : [...rest.slice(0, at), moved, ...rest.slice(at)];
  return {
    ...order,
    tickets: next,
    waves: waves.map((wave) => ({
      ...wave,
      tickets: next.filter(({ id }) => wave.tickets.includes(id)).map(({ id }) => id),
    })),
  };
}

/** Where a game's moves go, and what its moves that are on their way are found by. */
export const movePath = (gameId: string | undefined) =>
  `/games/${encodeURIComponent(gameId ?? '')}/build-order/plan/move`;

/** An answer with the moves the server may not have had yet, so a read in between never puts a step back. */
export const withPendingMoves = <T extends object>(client: QueryClient, gameId: string | undefined, order: T): T =>
  client
    .getMutationCache()
    .findAll({ mutationKey: [movePath(gameId)], status: 'pending' })
    .reduce((now, { state }) => withStepMoved(now, state.variables as Move), order);
