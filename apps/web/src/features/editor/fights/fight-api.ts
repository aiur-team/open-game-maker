import { queryOptions } from '@tanstack/react-query';

import type { ArenaPlacement } from '@ogm/contracts/browser';

import { api } from '../../../lib/api/client';

/** A layout of the arena that a creator saved under a name. */
export type SavedFight = { id: string; label: string; body: ArenaPlacement[]; createdBy: string; updatedAt: string };

const path = (gameId: string) => `/games/${encodeURIComponent(gameId)}/editor/saved/fight`;
const send = (url: string, method: 'POST' | 'PATCH', json: unknown) =>
  api<SavedFight>(url, { method, json, signal: AbortSignal.timeout(15_000) });

export const fightList = (gameId: string) =>
  queryOptions({
    queryKey: ['editor-saved', gameId, 'fight'],
    queryFn: ({ signal }) => api<{ saved: SavedFight[] }>(path(gameId), { signal }).then(({ saved }) => saved),
  });

export const newFight = (gameId: string, fight: Pick<SavedFight, 'label' | 'body'>) =>
  send(path(gameId), 'POST', fight);

export const changeFight = (gameId: string, id: string, change: { body?: ArenaPlacement[]; deleted?: boolean }) =>
  send(`${path(gameId)}/${encodeURIComponent(id)}`, 'PATCH', change);
