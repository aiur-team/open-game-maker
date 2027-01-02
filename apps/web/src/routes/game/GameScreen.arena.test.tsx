import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { host, renderGame } from './GameScreen.test.fixture';

/* Editor v2 opens the arena with its category (#3016), so a creator can be in it without having asked for it. */

const categories = [
  {
    ...{ id: 'arena', label: 'Arena', canvas: 'arena' },
    subcategories: [
      { id: 'monsters', label: 'Monsters', kind: 'assets', items: [{ id: 'slime', label: 'Slime', data: { hp: 3 } }] },
    ],
  },
];
const map = {
  ...{ id: 'map', label: 'Map', canvas: 'level' },
  subcategories: [{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Pool' } }],
};
const manifest = {
  ...{ id: 'game', sdk: '^1', title: 'Game', view: 'main', dimension: '2d', saves: false, tools: [], gizmos: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  inputs: { actions: {} },
  palette: { categories: [], items: [] },
  overrides: { aliases: {}, retired: [] },
  capabilities: [],
};

beforeEach(() => {
  localStorage.setItem('ogm.editor.shell', 'preview');
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 400, 800));
});

/** The editor at its first category. Everything it tells the game's arena goes through `sent`, and the game confirms at once. */
async function openEditor(editorCategories: unknown = categories, search = '') {
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  let operation = 0;
  host.controller.onArenaApplied.mockImplementation((callback) => ((applied = callback), vi.fn()));
  host.controller.editorArena.mockImplementation(({ phase }: { phase: 'edit' | 'play' | 'reset' | 'close' }) => {
    const operationId = `arena-${++operation}`;
    if (phase === 'reset' || phase === 'close') queueMicrotask(() => act(() => applied({ phase, operationId })));
    return operationId;
  });
  renderGame(`/g/game?mode=edit${search}`);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const state = { bridgeState: 'ready' as const, dropped: 0, manifest: { ...manifest, editorCategories } };
  act(() => host.mountGameFrame.mock.calls.at(-1)![0]!.onState!(state));
  const mode = await screen.findByRole('group', { name: 'Mode' });
  const press = async (name: 'Play' | 'Edit') => {
    const button = within(mode).getByRole('button', { name });
    await waitFor(() => expect(button).toBeEnabled());
    host.controller.editorArena.mockClear();
    fireEvent.click(button);
  };
  return { press };
}
async function openArena() {
  const editor = await openEditor();
  await waitFor(() => expect(sent()).toEqual(['edit']));
  return editor;
}
const sent = () => host.controller.editorArena.mock.calls.map(([{ phase }]) => phase);

it('goes on with the game when Play finds nothing in the arena, and shows the arena again on Edit', async () => {
  const { press } = await openArena();
  await press('Play');
  await waitFor(() => expect(host.controller.setMode).toHaveBeenLastCalledWith('play'));
  expect(sent()).toEqual(['close']);
  // The run is back before it goes on.
  expect(host.controller.editorArena.mock.invocationCallOrder[0]).toBeLessThan(
    host.controller.setMode.mock.invocationCallOrder.at(-1)!,
  );
  await press('Edit');
  await waitFor(() => expect(sent()).toEqual(['edit']));
  expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
});

it('has no moment to share while the arena holds the run', async () => {
  const { press } = await openArena();
  const share = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    return screen.findByRole('button', { name: 'Share this moment' });
  };
  expect(await share()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  await press('Play');
  await waitFor(() => expect(sent()).toEqual(['close']));
  expect(await share()).toBeEnabled();
});

it('plays the arena with something in it, and Edit resets it to what was placed', async () => {
  const { press } = await openArena();
  host.controller.project.mockResolvedValue([3, 0, 8]);
  fireEvent.click(screen.getByRole('button', { name: 'Slime' }));
  fireEvent.click(await screen.findByRole('application', { name: 'Place Slime' }), { clientX: 50, clientY: 50 });
  const layout = [expect.objectContaining({ enemy: 'slime', position: [3, 0, 8], data: { hp: 3 } })];
  await waitFor(() => expect(host.controller.editorArena).toHaveBeenLastCalledWith({ phase: 'edit', layout }));
  await press('Play');
  // Play starts once the room's save has settled.
  await waitFor(() => expect(host.controller.editorArena.mock.calls).toEqual([[{ phase: 'play', layout }]]));
  await press('Edit');
  expect(host.controller.editorArena.mock.calls).toEqual([[{ phase: 'reset', layout }]]);
});

it('lies over an open map scene, which is back once the creator leaves the arena', async () => {
  await openEditor([map, ...categories], '&scene=crypt');
  const scene = () => screen.queryByRole('textbox', { name: 'Map draft' });
  await waitFor(() => expect(scene()).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Arena' }));
  await waitFor(() => expect(sent()).toEqual(['edit']));
  expect(scene()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Map' }));
  await waitFor(() => expect(scene()).toBeInTheDocument());
  expect(sent()).toEqual(['edit', 'close']);
});
