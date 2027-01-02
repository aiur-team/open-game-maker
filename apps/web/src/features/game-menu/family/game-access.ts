import { useQuery } from '@tanstack/react-query';

import { api } from '../../../lib/api/client';

export type AccessUser = {
  email: string;
  name: string | null;
  userId: string | null;
  role: 'player' | 'maker' | 'admin';
  access: 'hide' | 'play' | 'edit';
  /** An invitation by email waits unopened. */
  invited?: true;
};
export const accessPath = (gameId: string) => `/games/${encodeURIComponent(gameId)}/access`;
export const gameAccessKey = (gameId: string) => ['game-access', gameId] as const;
export const useAccess = (gameId: string, enabled: boolean) =>
  useQuery({
    queryKey: gameAccessKey(gameId),
    queryFn: () => api<{ users: AccessUser[]; invited?: string[] }>(accessPath(gameId)),
    retry: false,
    enabled,
  });
