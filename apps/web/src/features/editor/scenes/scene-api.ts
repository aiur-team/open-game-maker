import { queryOptions, type QueryClient } from '@tanstack/react-query';

import type { SceneDoc } from '@ogm/contracts/browser';

import { api } from '../../../lib/api/client';
import { getEditorScenes } from '../api';
import { sceneTitle } from './scene-source';

/** A scene in the editor's list: its newest revision, and what the creator and the game's own check decided about it. */
export type ListedScene = {
  id: string;
  rev: number;
  author: string;
  updatedAt: string;
  ticket?: string;
  agents: Record<string, number>;
  /** Missing for a scene that goes by its id, empty until the creator names a new one. */
  name?: string;
  /** By the id of a field the game declares. Empty until the creator saves the scene's settings. */
  fields: Record<string, unknown>;
  /** The creator wants it in the game's pool. It plays there unless the game refused it. */
  inPool: boolean;
  /** Why the game's own check keeps it out of the pool. */
  refused?: string;
  /** Whether that check saw this revision with these values. */
  checked: boolean;
};

export type SceneDecision = Partial<Pick<ListedScene, 'name' | 'fields' | 'inPool'>> & { deleted?: boolean };

export type SceneRevisionSummary = {
  rev: number;
  author: string;
  label: string;
  createdAt: string;
  /** How many pieces and layers it changed. */
  changes: number;
};

export const sceneName = ({ id, name }: Pick<ListedScene, 'id' | 'name'>) => (name ?? sceneTitle(id)) || 'Untitled';

const path = (gameId: string, scene?: string, rest = '') =>
  `/games/${encodeURIComponent(gameId)}/editor/scenes${scene === undefined ? '' : `/${encodeURIComponent(scene)}`}${rest}`;

const send = <T>(url: string, method: 'POST' | 'PATCH' | 'PUT', json: unknown) =>
  api<T>(url, { method, json, signal: AbortSignal.timeout(15_000) });

export const sceneList = (gameId: string) =>
  queryOptions({
    queryKey: ['editor-scenes', gameId],
    queryFn: ({ signal }) => getEditorScenes(gameId, signal).then(({ scenes }) => scenes),
  });

export const sceneHistory = (gameId: string, scene: string) =>
  queryOptions({
    queryKey: ['editor-scenes', gameId, scene, 'history'],
    queryFn: ({ signal }) =>
      api<{ revisions: SceneRevisionSummary[] }>(path(gameId, scene, '/history'), { signal }).then(
        ({ revisions }) => revisions,
      ),
  });

/** Starts an empty scene, or a copy of one with its values. Either is a draft, and the server picks its id. */
export function newEditorScene(
  gameId: string,
  start: { name?: string; from?: string } = {},
): Promise<{ rev: number; doc: SceneDoc }> {
  return send(path(gameId), 'POST', start);
}

export function decideScene(
  gameId: string,
  scene: string,
  decision: SceneDecision & { seen?: Pick<ListedScene, 'name' | 'fields' | 'inPool'> },
): Promise<ListedScene> {
  return send(path(gameId, scene), 'PATCH', decision);
}

/** What the game's own check said about a revision with these values. The server drops it if either has changed. */
export function recordSceneCheck(
  gameId: string,
  scene: string,
  check: { rev: number; fields: ListedScene['fields']; refused: string | null },
): Promise<ListedScene> {
  return send(path(gameId, scene, '/check'), 'PUT', check);
}

/** Going back is one more revision, so nothing is lost. */
export function restoreSceneRevision(gameId: string, scene: string, rev: number): Promise<{ rev: number }> {
  return send(path(gameId, scene, '/restore'), 'POST', { rev });
}

/** Shows a scene's new state in the open list without reading the list again. */
export function keepListed(client: QueryClient, gameId: string, scene: ListedScene, deleted = false): void {
  client.setQueryData(sceneList(gameId).queryKey, (list) => {
    const others = list?.filter(({ id }) => id !== scene.id);
    return deleted ? others : others && [...others, scene];
  });
}
