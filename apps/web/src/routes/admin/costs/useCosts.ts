import { useMutation, useQuery } from '@tanstack/react-query';

import { ApiError } from '../../../lib/api/client';
import { adminKeys, adminRequest, invalidateAdmin } from '../api';
import type { AdminCosts, ProviderId } from './costs';

export type CostTarget = ProviderId | 'total';

/** Null while this server has no costs to give (#3721). */
export function useAdminCosts() {
  return useQuery({
    queryKey: adminKeys.costs(),
    queryFn: async () => {
      try {
        return await adminRequest<AdminCosts>('/admin/costs');
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
}

type Change =
  | { act: 'limit'; id: CostTarget; limitUsd: number; autoStop: boolean }
  | { act: 'stop'; id: CostTarget }
  | { act: 'resume'; id: CostTarget; limitUsd?: number };

/** One change at a time; every one ends in a fresh reading of the page, never a guess. */
export function useCostChanges() {
  const change = useMutation({
    mutationFn: ({ act, id, ...json }: Change) =>
      act === 'limit'
        ? adminRequest(`/admin/costs/${id}`, { method: 'PATCH', json })
        : adminRequest(`/admin/costs/${id}/${act}`, { method: 'POST', json }),
    onSuccess: () => invalidateAdmin(adminKeys.costs()),
  });
  const run = (next: Change, done?: () => void) => change.mutate(next, { onSuccess: done });
  return {
    isPending: change.isPending,
    isError: change.isError,
    reset: change.reset,
    setLimit: (id: CostTarget, limitUsd: number, autoStop: boolean, done?: () => void) =>
      run({ act: 'limit', id, limitUsd, autoStop }, done),
    stop: (id: CostTarget, done?: () => void) => run({ act: 'stop', id }, done),
    /** Without a limit it stays on until the period ends. */
    resume: (id: CostTarget, limitUsd?: number, done?: () => void) => run({ act: 'resume', id, limitUsd }, done),
  };
}
