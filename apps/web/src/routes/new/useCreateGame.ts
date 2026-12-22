import { useCallback, useRef } from 'react';

import { api, ApiError } from '../../lib/api/client';
import { getRepoVisibilityDefault } from '../../lib/api/auth';
import type { LogoSelection } from './new-game-logo';
import { suggestedGameTitle, type NewGameChoices } from './options';

type GameResponse = { id: string };
// `draftId` attaches the agreed answers to the game as it is created, so a stopped creation can be resumed.
type GameDetails = { title: string; logo?: LogoSelection; draftId?: string; draftRevision?: number };

export function useCreateGame() {
  const game = useRef<{
    id?: string;
    provisioningId?: string;
    promise?: Promise<string>;
    desired?: GameDetails;
    synced?: GameDetails;
    recoveringTitle?: boolean;
  }>({});
  return useCallback((choices: NewGameChoices, details?: GameDetails) => {
    const state = game.current;
    state.desired = details ?? { title: suggestedGameTitle(choices) };
    if (state.promise === undefined) {
      if (state.provisioningId === undefined) {
        state.synced = state.desired;
      }
      const path =
        state.provisioningId === undefined ? '/games' : `/games/${encodeURIComponent(state.provisioningId)}/provision`;
      state.promise = api<GameResponse>(path, {
        method: 'POST',
        reauthenticate: true,
        ...(state.provisioningId === undefined
          ? {
              json: {
                ...state.desired,
                repoVisibility: getRepoVisibilityDefault(),
              },
            }
          : {}),
      }).then(({ id }) => {
        state.id = id;
        state.provisioningId = undefined;
        return id;
      });
    }

    const synced = state.promise.then(async (id) => {
      while (state.recoveringTitle || state.desired?.logo) {
        const next = state.desired!;
        const titleChanged = state.synced?.title !== next.title;
        const logoChanged =
          next.logo && (titleChanged || JSON.stringify(state.synced?.logo) !== JSON.stringify(next.logo));
        if (!titleChanged && !logoChanged) break;
        await api<GameResponse>(`/games/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          json: {
            ...(titleChanged ? { title: next.title, preserveSlug: true } : {}),
            ...(logoChanged ? { logo: next.logo } : {}),
          },
        });
        state.synced = next;
      }
      return id;
    });
    state.promise = synced.catch((error: unknown) => {
      if (state.id === undefined) {
        if (
          error instanceof ApiError &&
          error.status === 502 &&
          typeof error.body === 'object' &&
          error.body !== null &&
          'error' in error.body &&
          error.body.error === 'repo_provisioning_failed' &&
          'details' in error.body &&
          typeof error.body.details === 'object' &&
          error.body.details !== null &&
          'gameId' in error.body.details &&
          typeof error.body.details.gameId === 'string'
        ) {
          state.provisioningId = error.body.details.gameId;
          state.recoveringTitle = true;
        }
        state.promise = undefined;
      } else {
        // The game already exists; a retry must PATCH it rather than create a duplicate.
        state.promise = Promise.resolve(state.id);
      }
      throw error;
    });
    return state.promise;
  }, []);
}
