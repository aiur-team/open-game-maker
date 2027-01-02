import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { documentQuery, orderPath } from './useBuildOrder';

type Move = { step: number; before: number | null };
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

/** Moves a step of the plan to where the maker put it: at once on the screen, then on the server (#4852). */
export function useMoveStep(gameId: string, creatorId: string | undefined, feature: string | undefined) {
  const client = useQueryClient();
  const { queryKey } = documentQuery(gameId, creatorId, feature);
  const scope = `${orderPath(gameId)}/plan/move`;
  const save = useMutation({
    mutationKey: [scope],
    // One after the other: each says where a step goes among the others, so they must arrive in their order.
    scope: { id: scope },
    mutationFn: (move: Move) => api(scope, { method: 'POST', json: move }),
    onSettled: (_answer, error) => {
      // The plan is read again when the last one is through, so an older answer never puts a step back for a moment.
      if (error || client.isMutating({ mutationKey: [scope] }) === 1) return client.invalidateQueries({ queryKey });
    },
  });
  return (move: Move) => {
    void client.cancelQueries({ queryKey });
    client.setQueryData<object>(queryKey, (order) => order && withStepMoved(order, move));
    save.mutate(move);
  };
}
