import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useCanvasView } from '../canvas-view';
import { arenaCategories, asset, openEditor, stubAssets } from './place.testing';
import { openScene, stubMap } from './scene.testing';

const navigation = vi.hoisted(() => ({
  chatDisabledReason: undefined as string | undefined,
  inView: { current: undefined as { scene?: string; panel?: string } | undefined },
}));
vi.mock('../panel-navigation', async (original) => ({
  ...(await original<typeof import('../panel-navigation')>()),
  usePanelNavigation: () => navigation,
}));
vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

beforeEach(() => {
  localStorage.clear();
  stubAssets();
});
afterEach(() => {
  cleanup();
  navigation.chatDisabledReason = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useCanvasView.setState({ places: new Map() });
});

type Editor = ReturnType<typeof openEditor>;
const message = () => document.querySelector('.ev-canvas .ent .hdl.msg');
const inView = (id: string) => act(() => useCanvasView.setState({ places: new Map([[id, { x: 0.5, y: 0.25 }]]) }));
/** Places the card, which selects the new thing, and returns its id. */
async function place(editor: Editor, name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
  fireEvent.click(screen.getByRole('application'), { clientX: 200, clientY: 244 });
  await waitFor(() => expect(editor.sessionStore.getState().selection).toHaveLength(1));
  return editor.arena().layout.at(-1)!.id;
}

it('has a button that takes it to the chat, by what the game calls it', async () => {
  const onAttachAssets = vi.fn();
  const editor = openEditor({ onAttachAssets });
  const id = await place(editor, 'Chief');
  expect(message()).toBeNull();
  inView(id);
  expect(message()).toHaveAccessibleName('Attach to the chat');
  fireEvent.click(message()!);
  expect(onAttachAssets).toHaveBeenCalledWith([{ id: 'arena/monsters/chief', name: 'Chief' }]);
  act(() => editor.sessionStore.getState().setSelection([]));
  expect(message()).toBeNull();
});

it('is what the open category calls it when another one has a thing with that id', async () => {
  const [arena] = arenaCategories;
  const spots = { id: 'spots', label: 'Spots', kind: 'assets' as const, items: [{ id: 'chief', label: 'Chief spot' }] };
  const map = { ...arena!, id: 'map', label: 'Map', canvas: 'scene' as const, subcategories: [spots] };
  const onAttachAssets = vi.fn();
  const editor = openEditor({ onAttachAssets, categories: [map, arena!] });
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  inView(await place(editor, 'Chief'));
  fireEvent.click(message()!);
  expect(onAttachAssets).toHaveBeenCalledWith([{ id: 'arena/monsters/chief', name: 'Chief' }]);
});

it('goes there as its approved asset, and not at all while the chat cannot change the game', async () => {
  const orc = asset('t1:dungeon/orc@1', 'Orc');
  stubAssets({ assets: [orc], approved: [orc.id] });
  const onAttachAssets = vi.fn();
  const editor = openEditor({ onAttachAssets });
  await screen.findByRole('button', { name: 'Orc' });
  inView(await place(editor, 'Orc'));
  expect(editor.arena().layout).toMatchObject([{ enemy: 'monsters', asset: orc.id }]);
  await waitFor(() => expect(message()).not.toBeNull());
  fireEvent.click(message()!);
  expect(onAttachAssets).toHaveBeenCalledWith([expect.objectContaining({ id: orc.id, name: 'Orc' })]);
  cleanup();

  const locked = openEditor({ onAttachAssets, agentEditDisabledReason: 'Sign in to edit.' });
  inView(await place(locked, 'Chief'));
  expect(message()).toBeNull();
  cleanup();

  navigation.chatDisabledReason = 'Only the owner can chat.';
  inView(await place(openEditor({ onAttachAssets }), 'Chief'));
  expect(message()).toBeNull();
});

it('tells the chat which scene and panel are open for as long as they are, by their ids alone', async () => {
  stubMap();
  const editor = await openScene({ scene: 'scene-1' });
  expect(navigation.inView.current).toEqual({ scene: 'scene-1', panel: expect.stringMatching(/^map(\/[a-z]+)?$/u) });
  editor.unmount();
  expect(navigation.inView.current).toBeUndefined();
});
