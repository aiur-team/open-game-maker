import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SceneRefusedError } from '@gm/host';
import type { EditorCategory, GameManifest, SceneHead, SceneOpening } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', () => ({ api, apiFetch: vi.fn(), sse: vi.fn(), ApiError: class extends Error {} }));

import { openInGame, refusalText } from './open-in-game';
import { sceneList, type ListedScene } from './scene-api';
import { sceneWork, setSceneRefused, setSceneSettings } from './scene-work';

const map = {
  id: 'map',
  label: 'Map',
  icon: 'map-folded',
  canvas: 'scene',
  subcategories: [
    {
      id: 'scenes',
      label: 'Scenes',
      kind: 'scenes',
      pool: { label: 'Dungeon pool' },
      fields: [
        { id: 'floors', label: 'Floors', kind: 'range', min: 1, max: 9, default: [1, 9] },
        { id: 'chance', label: 'How often', kind: 'slider', min: 0, max: 100, unit: '%', default: 35 },
      ],
    },
  ],
} as unknown as EditorCategory;
const head: SceneHead = {
  rev: 2,
  doc: { schemaVersion: 1, game: 'game', scene: 'hall', packAdapter: 'models-3d', layers: {}, objects: {}, hd2d: {} },
};
const hall: ListedScene = {
  id: 'hall',
  rev: 2,
  author: 'kevin',
  updatedAt: '2026-12-21T00:00:00.000Z',
  agents: {},
  fields: { floors: [2, 3], chance: 60 },
  inPool: true,
  checked: false,
};
const check = '/games/game/editor/scenes/hall/check';
const list = '/games/game/editor/scenes';

let client: QueryClient;
let answers: Record<string, () => unknown>;
const loadScene = vi.fn();
const open = (editorCategories: EditorCategory[] | null = [map], signal = new AbortController().signal) => {
  const manifest = { ...(editorCategories && { editorCategories }) } as GameManifest;
  const frame = {
    loadScene(opening: SceneOpening, leaving?: AbortSignal) {
      /* With it the frame drops a scene that is left while the game is not ready for one. */
      expect(leaving).toBe(signal);
      return loadScene(opening);
    },
    state: () => ({ bridgeState: 'ready' as const, dropped: 0, manifest }),
  };
  return openInGame({ client, frame, gameId: 'game', signal }, head);
};
const kept = () => client.getQueryData(sceneList('game').queryKey);
const asked = (url: string) => api.mock.calls.filter(([path]) => path === url);

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  answers = {
    [list]: () => ({ scenes: [hall] }),
    [check]: () => ({ ...hall, checked: true }),
  };
  api.mockImplementation(async (url: string) => answers[url]!());
});
afterEach(() => {
  vi.resetAllMocks();
  setSceneSettings('game', 'hall', undefined);
  setSceneRefused('game', 'hall', undefined);
});

it('opens a scene with the values the creator saved, and keeps that the game accepted it', async () => {
  await open();
  expect(loadScene).toHaveBeenCalledExactlyOnceWith({ ...head, fields: hall.fields });
  await vi.waitFor(() => expect(kept()).toEqual([{ ...hall, checked: true }]));
  expect(asked(check)[0]![1]).toMatchObject({ method: 'PUT', json: { rev: 2, fields: hall.fields, refused: null } });

  /* The same answer about the same revision isn't news. */
  await open();
  expect(asked(check)).toHaveLength(1);
});

it("keeps the game's reason for a scene it leaves out of its pool", async () => {
  answers[check] = () => ({ ...hall, checked: true, refused: 'door not connected' });
  loadScene.mockResolvedValueOnce('door not connected');
  await open();
  await vi.waitFor(() => expect(kept()).toEqual([{ ...hall, checked: true, refused: 'door not connected' }]));
  expect(asked(check)[0]![1]).toMatchObject({ json: { refused: 'door not connected' } });

  /* A scene it can't even show is refused too, and the game screen still hears that it failed. */
  loadScene.mockRejectedValueOnce(new SceneRefusedError('no doorway'));
  await expect(open()).rejects.toThrow('no doorway');
  await vi.waitFor(() => expect(asked(check)).toHaveLength(2));
  expect(asked(check)[1]![1]).toMatchObject({ json: { refused: 'no doorway' } });
});

it('says nothing about a scene when the game never answered', async () => {
  loadScene.mockRejectedValueOnce(new Error('request timed out'));
  await expect(open()).rejects.toThrow('request timed out');
  expect(asked(check)).toEqual([]);
});

it('opens unsaved values as the settings show them, and leaves the saved ones unchecked', async () => {
  setSceneSettings('game', 'hall', { fields: { chance: 5 } });
  await open();
  expect(loadScene).toHaveBeenCalledExactlyOnceWith({ ...head, fields: { floors: [2, 3], chance: 5 } });
  expect(asked(check)).toEqual([]);
});

it('tells the open settings why the game refuses their unsaved values, until it accepts them', async () => {
  setSceneSettings('game', 'hall', { fields: { chance: 5 } });
  loadScene.mockResolvedValueOnce('too big for dressing');
  await open();
  expect(sceneWork('game', 'hall').refused).toBe('too big for dressing');
  expect(asked(check)).toEqual([]);
  await open();
  expect(sceneWork('game', 'hall').refused).toBeUndefined();
});

it('sends no values for a scene nobody has saved in the new editor', async () => {
  answers[list] = () => ({ scenes: [{ ...hall, fields: {} }] });
  await open();
  expect(loadScene).toHaveBeenCalledExactlyOnceWith(head);
  await vi.waitFor(() => expect(asked(check)).toHaveLength(1));
});

it('reads the list again for a scene it lacks, and opens the scene even when the list is gone', async () => {
  client.setQueryData(sceneList('game').queryKey, []);
  await open();
  expect(asked(list)).toHaveLength(1);
  expect(loadScene).toHaveBeenLastCalledWith({ ...head, fields: hall.fields });

  client.clear();
  answers[list] = () => Promise.reject(new Error('offline'));
  await open();
  expect(loadScene).toHaveBeenLastCalledWith(head);
});

it('reads the list again when the scene has changed since the game was asked', async () => {
  answers[check] = () => Promise.reject(new Error('scene_revision_changed'));
  await open();
  await vi.waitFor(() => expect(client.getQueryState(sceneList('game').queryKey)?.isInvalidated).toBe(true));
});

it('leaves a game without a pool as it was', async () => {
  await open(null);
  await open([]);
  expect(loadScene.mock.calls).toEqual([[head], [head]]);
  expect(api).not.toHaveBeenCalled();
});

it('never opens a scene after a newer one', async () => {
  const controller = new AbortController();
  const opening = open([map], controller.signal);
  controller.abort();
  await expect(opening).rejects.toThrow();
  expect(loadScene).not.toHaveBeenCalled();
});

it('shows the reason a game gives, and hides a crash in its check', () => {
  expect(refusalText(new SceneRefusedError(' too big for a room '))).toBe('too big for a room');
  expect(refusalText(new SceneRefusedError('x'.repeat(300)))).toHaveLength(200);
  for (const crash of ['TypeError: undefined is not a function', 'Error', ''])
    expect(refusalText(new SceneRefusedError(crash))).toBe("the game can't open it");
  expect(refusalText(new Error('request timed out'))).toBe("the game can't open it");
});
