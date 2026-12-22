import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { useEditorShell } from '../../features/editor/shell/context';
import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import { editorSlots } from '../../features/editor/shell/slots';
import { useEditorControls } from '../../features/editor/shell/use-controls';
import { editorApi, host, renderGame } from './GameScreen.test.fixture';

const today = { ...editorSlots };
const Module = () => null;
const every = { tools: Module, assets: Module, test: Module, controls: Module, sound: Module };

/** Whatever modules exist by now, these tests decide which places are filled. */
function fill(slots: Partial<typeof editorSlots>) {
  for (const slot of Object.keys(editorSlots)) delete editorSlots[slot as keyof typeof editorSlots];
  Object.assign(editorSlots, slots);
}
afterEach(() => fill(today));

/** A game that still declares its v1 panels, as each one does until it has moved. */
async function openEditor(editorCategories: unknown, capabilities: string[] = []) {
  const { container } = renderGame('/g/game?mode=edit');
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
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({ bridgeState: 'ready', dropped: 0, manifest }));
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
  expect(await screen.findByRole('button', { name: /^Crypt/, hidden: true })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: hidden })).toBeNull();
});
