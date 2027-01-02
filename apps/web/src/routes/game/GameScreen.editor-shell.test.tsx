import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

// Before anything that reads the editor's API, which the fixture replaces.
import { editorApi, host, mapEditor, renderGame } from './GameScreen.test.fixture';
import { setSaveBeforePlay, usePlayAfterSave } from '../../features/editor/play-after-save';
import { useEditorShell } from '../../features/editor/shell/context';
import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import { editorSlots } from '../../features/editor/shell/slots';
import { filledPlaces } from '../../features/editor/shell/uses-shell';
import { useEditorControls } from '../../features/editor/shell/use-controls';

const today = { ...editorSlots };
const Module = () => null;
const every = { tools: Module, assets: Module, test: Module, controls: Module, sound: Module };

/** Whatever modules exist by now, these tests decide which places are filled. */
function fill(slots: Partial<typeof editorSlots>) {
  for (const places of [editorSlots, filledPlaces] as Partial<typeof editorSlots>[]) {
    for (const slot of Object.keys(places)) delete places[slot as keyof typeof places];
    Object.assign(places, slots);
  }
}
afterEach(() => {
  fill(today);
  setSaveBeforePlay(() => undefined);
});

/** A game that still declares its v1 panels, as each one does until it has moved. */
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

it('keeps a game with categories in the v1 editor while one of its places has no module', async () => {
  fill({ ...every, properties: Module }); /* `settings` is the one missing */
  const container = await openEditor(testCategories);
  expect(await screen.findByRole('button', { name: 'Arena' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Chat' })).toBeVisible();
  expect(container.querySelector('.ev')).toBeNull();
});

it('opens the shell for the same game once every place has its module', async () => {
  fill({ ...every, properties: Module, settings: Module });
  const container = await openEditor(testCategories);
  await waitFor(() => expect(container.querySelector('.ev')).toBeVisible());
  expect(screen.getByRole('navigation', { name: 'Categories' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull();
});

it('shows no tools of the v1 editor while the game has not said which editor it has', async () => {
  editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'crypt', rev: 1, author: 'owner' }] });
  const { container } = renderGame('/g/game?mode=edit');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const seen = () => ({
    scenes: screen.queryByRole('button', { name: 'Scenes' }) !== null,
    library: screen.queryByRole('button', { name: 'Library' }) !== null,
    nav: container.querySelector('.editor-scroll-edge') !== null,
  });
  expect(seen()).toEqual({ scenes: false, library: false, nav: false });
  expect(screen.getByRole('button', { name: /^Play$/ })).toBeVisible();

  /* A game that stops before it says so keeps them, as before. */
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({ bridgeState: 'error', dropped: 0 }));
  await waitFor(() => expect(seen()).toMatchObject({ scenes: true, nav: true }));
});

it('shows the build’s pictures on the tiles of a game that has no cards of its own', async () => {
  const FirstCard = () => <p>{useEditorShell().editor.manifest?.palette.items[0]?.label}</p>;
  fill({ ...every, properties: Module, settings: Module, assets: FirstCard });
  const container = await openEditor(
    testCategories.map((category) => ({ ...category, screenshot: 'editor/tile.png' })),
  );
  expect(await screen.findByText('Grass')).toBeVisible(); /* one of the app's cards */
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

it.each([
  ['the build’s design did not load', true, 'Games', 'Scenes'],
  ['someone else is editing too', false, 'Scenes', 'Games'],
])('never draws Back over the Scenes button when %s (#3658)', async (_, ok, shown, hidden) => {
  fill({ ...every, properties: Module, settings: Module });
  editorApi.getBuildDesign.mockRejectedValue(new Error('api_500'));
  if (!ok) editorApi.acquireLease.mockResolvedValue({ ok, kind: 'lease-lost', holder: 'creator' });
  editorApi.getEditorScenes.mockResolvedValue({ scenes: [{ id: 'crypt', rev: 1, author: 'owner' }] });
  await openEditor(testCategories);
  expect(await screen.findByRole('button', { name: shown })).toBeVisible();
  /* The Scenes category replaces the scene strip as soon as the new editor shows. */
  if (ok) expect(screen.queryByRole('button', { name: /^Crypt/, hidden: true })).toBeNull();
  else expect(await screen.findByRole('button', { name: /^Crypt/, hidden: true })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: hidden })).toBeNull();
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
