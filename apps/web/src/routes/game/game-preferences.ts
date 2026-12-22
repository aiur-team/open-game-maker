import { useMutation, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { GameMetadata } from '../../features/editor/api';
import { api } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';

/** Actions that control the game's listing preferences for its editor. */
export function useGamePreferenceActions({
  gameId,
  game,
  mode,
  canEdit,
  queryClient,
}: {
  gameId: string;
  game: GameMetadata | undefined;
  mode: 'edit' | 'play';
  canEdit: boolean;
  queryClient: QueryClient;
}) {
  const demoPreference = useMutation({
    mutationFn: (demo: boolean) => api(`/games/${encodeURIComponent(gameId)}`, { method: 'PATCH', json: { demo } }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
    onError: () => pushToast('Could not update Demo setting'),
  });
  const releasePreference = useMutation({
    mutationFn: (releaseState: 'released' | 'coming_soon') =>
      api(`/games/${encodeURIComponent(gameId)}`, {
        method: 'PATCH',
        json: { releaseState, preserveVisibility: true },
      }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['game', gameId] }),
        queryClient.invalidateQueries({ queryKey: ['games'] }),
      ]),
    onError: () => pushToast('Could not update Coming Soon setting'),
  });
  const preferenceAction = useMemo(
    () =>
      mode === 'edit' && canEdit && game
        ? [
            {
              id: 'demo',
              label: 'Demo',
              icon: 'settings',
              checked: game.demo ?? false,
              disabled: demoPreference.isPending,
              onSelect: () => demoPreference.mutate(!game!.demo),
            },
            ...(game.canManageRelease
              ? [
                  {
                    id: 'coming-soon',
                    label: 'Coming Soon',
                    icon: 'settings',
                    checked: game.releaseState === 'coming_soon',
                    disabled: releasePreference.isPending,
                    onSelect: () =>
                      releasePreference.mutate(game!.releaseState === 'coming_soon' ? 'released' : 'coming_soon'),
                  },
                ]
              : []),
          ]
        : [],
    [
      mode,
      canEdit,
      game,
      demoPreference.isPending,
      demoPreference.mutate,
      releasePreference.isPending,
      releasePreference.mutate,
    ],
  );
  return preferenceAction;
}
