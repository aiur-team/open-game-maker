import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api/client';
import { movePath, withStepMoved, type Move } from './step-moves';
import { documentQuery } from './useBuildOrder';

/** Moves a step of the plan to where the maker put it: at once on the screen, then on the server (#4852). */
export function useMoveStep(gameId: string, creatorId: string | undefined, feature: string | undefined) {
  const client = useQueryClient();
  const { queryKey } = documentQuery(gameId, creatorId, feature);
  const path = movePath(gameId);
  const mutationKey = [path];
  const save = useMutation({
    mutationKey,
    // One after the other: each says where a step goes among the others, so they must arrive in their order.
    scope: { id: path },
    mutationFn: (move: Move) => api(path, { method: 'POST', json: move }),
    onSettled: () => {
      // The last one reads the plan again; a refused move goes back with it.
      if (client.isMutating({ mutationKey }) === 1) void client.invalidateQueries({ queryKey });
    },
  });
  return {
    failed: save.isError,
    move: (move: Move) => {
      void client.cancelQueries({ queryKey });
      client.setQueryData<object>(queryKey, (order) => order && withStepMoved(order, move));
      save.mutate(move);
    },
  };
}
