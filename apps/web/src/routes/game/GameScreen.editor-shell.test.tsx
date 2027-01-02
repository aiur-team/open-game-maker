import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import type { GameManifest } from '@ogm/contracts/browser';

// Before anything that reads the editor's API, which the fixture replaces.
import { editorApi, fallbackAdmission, host, mapEditor, renderGame } from './GameScreen.test.fixture';
import { setSaveBeforePlay, usePlayAfterSave } from '../../features/editor/play-after-save';
import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import { editorSlots } from '../../features/editor/shell/slots';
import { useEditorControls } from '../../features/editor/shell/use-controls';
import blobs from '../../../../../packages/contracts/fixtures/live-builds/manifests/blobs.json';
import loki from '../../../../../packages/contracts/fixtures/live-builds/manifests/house-of-loki.json';
import restorebound from '../../../../../packages/contracts/fixtures/live-builds/manifests/restorebound.json';

const today = { ...editorSlots };
const Module = () => null;
const every = { tools: Module, assets: Module, test: Module, controls: Module, sound: Module };

/** Whatever modules exist by now, these tests decide which places are filled. */
function fill(slots: Partial<typeof editorSlots>) {
  for (const slot of Object.keys(editorSlots)) delete editorSlots[slot as keyof typeof editorSlots];
  Object.assign(editorSlots, slots);
}
afterEach(() => {
  fill(today);
  setSaveBeforePlay(() => undefined);
});

/** A game that still declares its old panels, as those do that have them. */
async function openEditor(editorCategories: unknown, capabilities: string[] = [], scene?: string) {
  const { container } = renderGame(`/g/game?mode=edit${scene ? `&scene=${scene}` : ''}`);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const manifest = {
    ...{ id: 'game', sdk: '^1', title: 'Game', view: 'main', dimension: '2d', saves: false, tools: [], gizmos: {} },
    presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
    inputs: { actions: {} },
    palette: { categories: [], items: [] },
    overrides: { aliases: {}, retired: [] },
    ...(capabilities.length === 0 && {
      controls: testControls,
      editorPanels: [{ id: 'arena', controls: [], arena: { enemies: [{ id: 'slime', label: 'Slime' }] } }],
    }),
    capabilities,
    editorCategories,
  };
  const state = { bridgeState: 'ready' as const, dropped: 0, manifest, sceneLoading: scene !== undefined };
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!(state));
  return container;
}

const live = { blobs, loki, restorebound } as unknown as Record<string, GameManifest>;
const withoutCategories = (manifest: GameManifest) => ({ ...manifest, editorCategories: undefined });
const imported = { ...live.restorebound!, capabilities: ['external-game', 'no-snapshot'] };

/** A published build in the editor, as its own manifest declares it. */
async function openBuild(manifest: object, state: object = {}) {
  const view = renderGame('/g/game?mode=edit');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const ready = { bridgeState: 'ready' as const, dropped: 0, manifest, ...state };
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!(ready));
  await waitFor(() => expect(view.container.querySelector('.ev')).toBeVisible());
  return view;
}

it.each([
  ['only the old panels', withoutCategories(live.loki!)],
  ['nothing at all', live.restorebound!],
  ['nothing, and was imported', imported],
])('is Play and the chat for a build that declares %s', async (_, manifest) => {
  const { container } = await openBuild(manifest);
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('application')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(container.querySelector('#edit-chat')).toHaveClass('library-composer');
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Play$/ }));
  await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('play'));
});

it.each([
  ['a build that declares no editor', live.restorebound!, 1],
  ['a build of old panels', withoutCategories(live.loki!), 0],
  ['a build with categories', live.blobs!, 0],
])('has Replay only where there is no other editor: %s', async (_, manifest, buttons) => {
  Object.assign(host.controller, { seekReplay: vi.fn() });
  onTestFinished(() => void Reflect.deleteProperty(host.controller, 'seekReplay'));
  await openBuild({ ...manifest, capabilities: [] });
  await act(async () => {});
  expect(screen.queryAllByRole('button', { name: 'Replay' })).toHaveLength(buttons);
});

it('lays nothing over a game whose categories have no canvas', async () => {
  const { container } = await openBuild(live.blobs!);
  expect(await screen.findByRole('navigation', { name: 'Categories' })).toBeVisible();
  const game = container.querySelector('.game-stage')!;
  const middle = { pointerId: 1, clientX: 160, clientY: 90 };
  fireEvent.pointerDown(game, middle);
  fireEvent.pointerUp(game, middle);
  fireEvent.click(game, middle);
  await act(async () => {});
  expect(screen.queryByRole('application')).toBeNull();
  expect(container.querySelector('.ent, .gizmo-overlay')).toBeNull();
  expect(host.controller.pick).not.toHaveBeenCalled();
  expect(host.controller.select).not.toHaveBeenCalled();
  expect(editorApi.postTransaction).not.toHaveBeenCalled();
  expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
});

it('takes no notice of a build that hides a panel it has no category for', async () => {
  const tuning = { visible: false, values: { 'enemy.speed': 3 } };
  const manifest = { ...live.blobs!, editorPanels: [{ id: 'tuning', controls: [] }] };
  await openBuild(manifest, { editorPanels: { tuning } });
  const categories = await screen.findByRole('navigation', { name: 'Categories' });
  expect([...categories.querySelectorAll('.ctile')].map((tile) => tile.getAttribute('aria-label'))).toEqual(
    live.blobs!.editorCategories!.map(({ label }) => label),
  );
});

it('shows Play, Edit, the menu and the chat, and no tool, until the game says what it has', async () => {
  const { container } = renderGame('/g/game?mode=edit');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  for (const name of [/^Play$/, /^Edit$/, 'Menu']) expect(screen.getByRole('button', { name })).toBeVisible();
  expect(container.querySelector('#edit-chat')).toHaveClass('library-composer');
  for (const name of ['Scenes', 'Library', 'Chat', 'Undo', 'Settings', 'Replay'])
    expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByLabelText('Game editor')).toBeNull();
});

it('opens the map of a linked scene, and the other scenes, when the game does not start', async () => {
  mapEditor.real = true;
  const layers = { objects: { kind: 'objects', order: 0 } };
  const doc = {
    schemaVersion: 1,
    game: 'game',
    scene: 'crypt',
    packAdapter: 'models-3d',
    layers,
    objects: {},
    hd2d: {},
  };
  editorApi.getEditorScene.mockResolvedValue({ doc, rev: 3, author: 'owner', sprites: {} });
  editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'attic', rev: 1, author: 'owner' }] });
  const { container } = renderGame('/g/game?mode=edit&scene=crypt');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  expect(container.querySelector('.scene-strip')).toBeNull();
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({ bridgeState: 'error', dropped: 0 }));
  await waitFor(() => expect(container.querySelector('.map-editor')).toBeVisible());
  /* Dimmed, as nothing was drawn yet. */
  expect(await screen.findByRole('button', { name: 'Saved' })).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: /^Attic/, hidden: true })).toBeInTheDocument();
});

it('shows the tools switched off, with the reason, while someone else edits', async () => {
  editorApi.acquireLease.mockResolvedValue({ ok: false, kind: 'lease-lost', holder: 'creator' });
  await openEditor(testCategories);
  expect(await screen.findByRole('navigation', { name: 'Categories' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(screen.getByRole('slider', { name: 'Enemy speed' })).toBeDisabled();
  expect(screen.getByText('Editing moved to creator')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
  expect(editorApi.postTransaction).not.toHaveBeenCalled();
});

it('switches the tools on once the other one leaves, in the category that is open', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => void vi.useRealTimers());
  editorApi.acquireLease.mockResolvedValueOnce({ ok: false, kind: 'lease-lost', holder: 'creator' });
  await openEditor(testCategories);
  fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
  await waitFor(() => expect(screen.getByRole('slider', { name: 'Enemy speed' })).toBeDisabled());
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  await waitFor(() => expect(screen.getByRole('slider', { name: 'Enemy speed' })).toBeEnabled());
  expect(screen.queryByText('Editing moved to creator')).toBeNull();
}, 15_000);

it('shows the build’s pictures on the tiles of a game', async () => {
  fill({ ...every, properties: Module, settings: Module });
  const container = await openEditor(
    testCategories.map((category) => ({ ...category, screenshot: 'editor/tile.png' })),
  );
  await waitFor(() => expect(container.querySelector('.ctile img')).not.toBeNull());
  const picture = container.querySelector('.ctile img');
  expect(picture).toHaveAttribute('src', '/api/v1/artifacts/media/d/game/build/editor/tile.png');
});

it.each([
  ['a game', []],
  ['an external game', ['external-game', 'no-snapshot']],
])('opens the shell, with play and chat only, for %s that declares no categories', async (_, capabilities) => {
  fill({});
  const container = await openEditor([], capabilities);
  await waitFor(() => expect(container.querySelector('.ev')).toBeVisible());
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.getByRole('button', { name: /^Play$/ })).toBeVisible();
  expect(container.querySelector('#edit-chat')).toHaveClass('library-composer');
});

it('plays an open scene in place, and Edit goes back to it', async () => {
  fill({ tools: Module, scenes: Module, properties: Module });
  mapEditor.real = true;
  const doc = {
    ...{ schemaVersion: 1, game: 'game', scene: 'crypt-hall', packAdapter: 'models-3d' },
    ...{ layers: { objects: { kind: 'objects', order: 0 } }, objects: {}, hd2d: {} },
  };
  editorApi.getEditorScene.mockResolvedValue({ doc, rev: 3, author: 'owner', sprites: {} });
  const scenes = { id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Pool' } };
  const map = { id: 'map', label: 'Map', icon: 'map-folded', canvas: 'scene', subcategories: [scenes] };
  const container = await openEditor([map], [], 'crypt-hall');
  const mode = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}$`) });
  await waitFor(() => expect(container.querySelector('.map-editor')).toBeVisible());
  await waitFor(() => expect(mode('Play')).toBeEnabled());
  expect(host.controller.loadScene.mock.calls).toEqual([[{ doc, rev: 3 }, expect.any(AbortSignal)]]);
  /* The panel lists the scenes, so today's strip over the game would be a second list. */
  expect(container.querySelector('.scene-strip')).toBeNull();

  /* A second press changes nothing: the scene, or the floor that holds it, plays on. */
  for (let press = 0; press < 2; press++) fireEvent.click(mode('Play'));
  await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('play'));
  expect(container.querySelector('.map-editor')).toBeNull();
  expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit&scene=crypt-hall');

  fireEvent.click(mode('Edit'));
  await waitFor(() => expect(container.querySelector('.map-editor')).toBeVisible());
  await waitFor(() => expect(host.controller.loadScene).toHaveBeenCalledTimes(2));
  expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
  expect(host.mountGameFrame).toHaveBeenCalledOnce();
});

it('says so when the build’s shipped design does not load, since nothing can be compared with it', async () => {
  fill({ ...every, properties: Module, settings: Module, assets: () => <p>{useEditorControls([]).error}</p> });
  editorApi.getBuildDesign.mockRejectedValue(new Error('api_500'));
  await openEditor(testCategories);
  expect(await screen.findByText(/^Could not load editor defaults/)).toBeVisible();
});

/* The scene list is a category, so the way back to the games never shares its corner with a second one (#3658). */
it.each([
  ['the build’s design did not load', true],
  ['someone else is editing too', false],
])('has Back and no scene chips over the game when %s', async (_, ok) => {
  fill({ ...every, properties: Module, settings: Module });
  editorApi.getBuildDesign.mockRejectedValue(new Error('api_500'));
  if (!ok) editorApi.acquireLease.mockResolvedValue({ ok, kind: 'lease-lost', holder: 'creator' });
  editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'crypt', rev: 1, author: 'owner' }] });
  await openEditor(testCategories);
  expect(await screen.findByRole('button', { name: 'Games' })).toBeVisible();
  await act(async () => {});
  expect(screen.queryByRole('button', { name: /^Crypt/, hidden: true })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Scenes' })).toBeNull();
});

it('starts the game menu’s Play after the room is saved, once, so the game has every piece (#5299)', async () => {
  fill({ ...every, properties: Module, settings: Module });
  let saved!: () => void;
  const saving = new Promise<void>((resolve) => (saved = resolve));
  const save = vi.fn(() => saving);
  const container = await openEditor(testCategories);
  await waitFor(() => expect(container.querySelector('.ev')).toBeVisible());
  setSaveBeforePlay(save);
  const playing = () => container.querySelector('.ev')!.hasAttribute('data-playing');

  const bar = screen.getByRole('button', { name: /^Play$/ });
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(within(screen.getByRole('group', { name: 'Menu' })).getByRole('button', { name: 'Play' }));
  fireEvent.click(bar);
  await act(async () => {});
  expect(playing()).toBe(false);
  expect(save).toHaveBeenCalledOnce();

  await act(async () => saved());
  await waitFor(() => expect(playing()).toBe(true));
});

it('does not start a game that was left while Play waited for its save (#5299)', async () => {
  let saved!: () => void;
  const saving = new Promise<void>((resolve) => (saved = resolve));
  setSaveBeforePlay(() => saving);
  const play = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => usePlayAfterSave('left', play), { wrapper });
  result.current();
  unmount();
  await act(async () => saved());
  expect(play).not.toHaveBeenCalled();
});
