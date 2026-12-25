import { useQuery } from '@tanstack/react-query';

import { ApiError } from '../../lib/api/client';
import { untilAnswered } from '../admin/last-answer';
import type { Branch } from './types';
import { readList } from '../../lib/api/read-list';

type BranchesResponse = Branch[] | { branches: Branch[] };

export function jobBranchName(branchId: string, branches: readonly Branch[] | undefined): string {
  return branches?.find(({ id }) => id === branchId)?.name === 'main' ? 'main' : branchId;
}

export function useBranches(gameId: string | null) {
  return useQuery({
    queryKey: ['games', gameId, 'branches'],
    enabled: gameId !== null,
    queryFn: async () => {
      if (gameId === null) return [];
      try {
        const response = await readList<BranchesResponse>(`/games/${encodeURIComponent(gameId)}/branches`);
        return Array.isArray(response) ? response : response.branches;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return [mainBranch(gameId)];
        throw error;
      }
    },
    refetchInterval: untilAnswered,
  });
}

export function mainBranch(gameId: string): Branch {
  return {
    id: 'main',
    gameId,
    name: 'main',
    gitRef: 'main',
    forkPoint: null,
    headRev: 0,
    latestBuildId: null,
    status: 'active',
    createdBy: 'system',
    createdAt: '1970-01-01T00:00:00.000Z',
  };
}
