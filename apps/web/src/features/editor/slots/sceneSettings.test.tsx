import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorCategory } from '@ogm/contracts/browser';

const api = vi.hoisted(() => vi.fn());
const pushToast = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api/client', async (actual) => ({ ...(await actual<object>()), api }));
vi.mock('../../../lib/notify/slice', () => ({ pushToast }));
vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));

import { ApiError } from '../../../lib/api/client';
import { record } from '../map/edit';
import type { ListedScene } from '../scenes/scene-api';
import {
  readScene,
  sceneWork,
  setSceneDrawing,
  setSceneRefused,
  setSceneSettings,
  watchScene,
} from '../scenes/scene-work';
import { renderEditor } from '../shell/shell.testing';
import SceneSettings from './sceneSettings';
import Settings from './settings';

const map: EditorCategory = {
  id: 'map',
  label: 'Map',
  icon: 'map-folded',
  canvas: 'scene',
  subcategories: [
    { id: 'floors-walls', label: 'Floors & walls', kind: 'assets', items: [{ id: 'floor', label: 'Floor' }] },
    {
      id: 'scenes',
      label: 'Scenes',
      kind: 'scenes',
      pool: { label: 'Dungeon pool' },
      fields: [
        { id: 'floors', label: 'Floors', kind: 'range', min: 1, max: 9, default: [1, 9] },
        { id: 'chance', label: 'How often', kind: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 35 },
      ],
    },
  ],
};
const table = { asset: 't3:pack/table', pose: { x: 1, y: 1 }, layer: 'objects' };
const doc = {
  ...{ schemaVersion: 1 as const, game: 'game', scene: 'hall', packAdapter: 'models-3d', hd2d: {}, objects: { table } },
  layers: { objects: { kind: 'objects' as const, order: 0 } },
};
let hall: ListedScene;
let fail: string | undefined;
const sent = () => api.mock.calls.filter(([, options]) => options?.method).map(([path, { json }]) => ({ path, json }));
const path = '/games/game/editor/scenes/hall';
const watcher = { onHead: vi.fn(), onSaving: vi.fn() };
let stop: () => void;

beforeEach(async () => {
  localStorage.clear();
  hall = {
    ...{ id: 'hall', rev: 1, author: 'kevin', updatedAt: '2026-12-21T10:00:00.000Z', agents: {}, name: 'Crypt hall' },
    ...{ fields: { chance: 60 }, inPool: false, checked: true },
  };
  fail = undefined;
  api.mockImplementation(async (url: string, { method, json }: { method?: string; json?: object } = {}) => {
    if (method && fail === method) throw new Error('offline');
    if (method === 'PATCH') return (hall = { ...hall, ...json });
    if (method === 'POST') return { rev: 2, doc: (json as { doc: object }).doc };
    return url === path ? { rev: 1, doc, author: null, sprites: {} } : { scenes: [hall] };
  });
  await readScene('game', 'hall');
  stop = watchScene('game', 'hall', watcher);
});
afterEach(() => {
  cleanup();
  stop();
  setSceneSettings('game', 'hall', undefined);
  setSceneRefused('game', 'hall', undefined);
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });
const slider = (name: string) => screen.getByRole('slider', { name });
async function openSettings(options: Parameters<typeof renderEditor>[0] = {}) {
  const view = renderEditor({
    categories: [map],
    slots: { sceneSettings: SceneSettings, scenes: () => <p>The list</p> },
    editorSearch: 'scene=hall',
    ...options,
  });
  fireEvent.click(button('Settings'));
  await screen.findByRole('textbox', { name: 'Scene name' });
  return view;
}

it("saves the scene's name, pool and every declared setting as shown, then shows the list", async () => {
  await openSettings();
  expect(screen.getByRole('textbox', { name: 'Scene name' })).toHaveValue('Crypt hall');
  expect(slider('How often')).toHaveValue('60');
  fireEvent.change(screen.getByRole('textbox', { name: 'Scene name' }), { target: { value: 'Bone hall' } });
  fireEvent.click(screen.getByRole('switch', { name: 'In the pool' }));
  fireEvent.change(slider('How often'), { target: { value: '20' } });
  fireEvent.click(button('Save'));
  expect(await screen.findByText('The list')).toBeVisible();
  const saved = { name: 'Bone hall', inPool: true, fields: { floors: [1, 9], chance: 20 } };
  const seen = { name: 'Crypt hall', inPool: false, fields: { floors: [1, 9], chance: 60 } };
  expect(sent()).toEqual([{ path, json: { ...saved, seen } }]);
  /* The game checks the scene again with what is saved now. */
  expect(sceneWork('game', 'hall').settings).toBeUndefined();
  expect(watcher.onHead).toHaveBeenCalled();
});

it('says that somebody else changed the same setting, and replaces theirs only with the next save', async () => {
  await openSettings();
  fireEvent.change(slider('How often'), { target: { value: '20' } });
  hall = { ...hall, fields: { chance: 80 } };
  api.mockImplementationOnce(async () => {
    throw new ApiError(409, { error: 'scene_settings_changed' });
  });
  fireEvent.click(button('Save'));
  const message = 'Not saved: someone else changed the same settings. Save again to replace theirs.';
  await waitFor(() => expect(pushToast).toHaveBeenCalledWith(message));
  expect(slider('How often')).toHaveValue('20');
  fireEvent.click(button('Save'));
  expect(await screen.findByText('The list')).toBeVisible();
  const chances = sent().map(({ json }) => (json as { seen: { fields: { chance: number } } }).seen.fields.chance);
  expect(chances).toEqual([60, 80]);
});

it('saves the unsaved drawing too, and stays open when that fails', async () => {
  const { drawing } = sceneWork('game', 'hall');
  const drawn = { ...doc, bounds: { width: 4, height: 4 } };
  setSceneDrawing('game', 'hall', { ...drawing!, history: record(drawing!.history, drawn) });
  fail = 'POST';
  await openSettings();
  fireEvent.click(button('Save'));
  await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Not saved'));
  expect(button('Save')).toBeEnabled();
  expect(screen.queryByText('The list')).toBeNull();

  fail = undefined;
  fireEvent.click(button('Save'));
  expect(await screen.findByText('The list')).toBeVisible();
  expect(sent().at(-1)).toMatchObject({ path: `${path}/revisions`, json: { baseRev: 1, doc: drawn } });
});

it('keeps what the creator changed while the panel is closed, and when it could not be saved', async () => {
  fail = 'PATCH';
  await openSettings();
  fireEvent.change(slider('How often'), { target: { value: '20' } });
  fireEvent.click(button('Save'));
  await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Not saved'));
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByText('Crypt hall'));
  expect(screen.queryByRole('slider', { name: 'How often' })).toBeNull();
  fireEvent.click(button('Settings'));
  expect(slider('How often')).toHaveValue('20');
});

it('asks the game about a changed setting, and shows why it refuses the scene', async () => {
  await openSettings();
  fireEvent.change(slider('How often'), { target: { value: '20' } });
  await waitFor(() => expect(watcher.onHead).toHaveBeenCalledOnce(), { timeout: 2_000 });
  setSceneRefused('game', 'hall', 'too big for a room');
  expect(await screen.findByText('Draft: too big for a room')).toBeVisible();
});

/* V2SceneSettings.dc.html has no line above the buttons, and V2SceneNew.dc.html calls a new scene a plain draft. */
it('gives the reason for an empty scene only once it should be in the pool', async () => {
  const { drawing } = sceneWork('game', 'hall');
  const empty = { ...doc, objects: {} };
  setSceneDrawing('game', 'hall', { ...drawing!, saved: empty, history: { ...drawing!.history, present: empty } });
  setSceneRefused('game', 'hall', 'empty');
  await openSettings();
  expect(screen.queryByText('Draft: empty')).toBeNull();
  fireEvent.click(screen.getByRole('switch', { name: 'In the pool' }));
  expect(screen.getByText('Draft: empty')).toBeVisible();
  setSceneDrawing('game', 'hall', drawing!);
});

it('says so when the scene is gone', async () => {
  api.mockResolvedValue({ scenes: [] });
  renderEditor({ categories: [map], slots: { sceneSettings: SceneSettings }, editorSearch: 'scene=hall' });
  fireEvent.click(button('Settings'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the scene');
});

it('offers the asset search in the header, as on the boards', async () => {
  await openSettings();
  expect(screen.getByRole('button', { name: 'Search assets' })).toBeVisible();
});

it('offers it in the Map’s own settings too', async () => {
  renderEditor({ categories: [{ ...map, settings: { controls: [] } }], slots: { settings: Settings } });
  fireEvent.click(button('Settings'));
  expect(await screen.findByRole('button', { name: 'Search assets' })).toBeVisible();
});
