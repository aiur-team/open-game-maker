import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

// Before anything that reads the editor's API, which the fixture replaces.
import { branchList, editorApi, fallbackAdmission, host, renderGame } from './GameScreen.test.fixture';
import type { OgmHost } from '../../app/testHook';
import { testCategories, testControls } from '../../features/editor/shell/shell.testing';
import * as gamepad from '../../lib/input/gamepad';

type Failure = { phase: 'edit' | 'play' | 'reset' | 'close'; operationId: string; message: string };

const manifest = {
  ...{ id: 'arena-game', sdk: '^1', title: 'Arena', view: 'main', dimension: '2d', saves: false },
  ...{ tools: [], gizmos: {}, capabilities: [], palette: { categories: [], items: [] }, controls: testControls },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  inputs: { actions: {} },
  overrides: { aliases: {}, retired: [] },
  editorCategories: testCategories,
};
const report = (state: object = {}) =>
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({ bridgeState: 'ready', dropped: 0, manifest, ...state }),
  );

/** The editor of a game with an arena, with its frame on the page. */
async function openArena() {
  const baseHost = { route: () => '/g/game', navigate: vi.fn(), register: vi.fn(), get: vi.fn() };
  window.__ogmHost = { ...baseHost, version: 1, snapshot: () => ({ route: '/g/game', registered: [] }) };
  const { container } = renderGame('/g/game?mode=edit&test');
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  const iframe = document.createElement('iframe');
  container.querySelector('.game-frame')!.append(iframe);
  host.controller.focusGame.mockImplementation(() => iframe.focus());
  report();
  await waitFor(() => expect(sent()).toMatchObject({ phase: 'edit' }));
  return { container, iframe };
}
const sent = () => host.controller.editorArena.mock.lastCall?.[0];
const mode = (name: 'Play' | 'Edit') =>
  within(screen.getByRole('group', { name: 'Mode' })).getByRole('button', { name });
async function placeBrute() {
  fireEvent.click(await screen.findByRole('button', { name: /^Brute/ }));
  fireEvent.click(screen.getByRole('application', { name: 'Place Brute' }), { clientX: 0, clientY: 0 });
}
const brute = expect.objectContaining({ enemy: 'brute', position: [3, 0, 8] });
beforeEach(() => void host.controller.project.mockResolvedValue([3, 0, 8]));

it('plays the arena with the keyboard in the game, and gives it back when the menus close', async () => {
  const setPlayMode = vi.spyOn(gamepad, 'setPlayMode');
  const { container, iframe } = await openArena();
  await placeBrute();
  await waitFor(() => expect(sent()).toMatchObject({ layout: [brute] }));
  await waitFor(() => expect(mode('Play')).toBeEnabled());
  fireEvent.click(mode('Play'));
  expect(sent()).toMatchObject({ phase: 'play', layout: [brute] });
  expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
  expect(setPlayMode).toHaveBeenLastCalledWith(true);
  expect(iframe).toHaveFocus();

  const menu = screen.getByRole('button', { name: 'Menu' });
  const globalMenu = screen.getByRole('button', { name: 'Global menu' });
  menu.focus();
  fireEvent.click(menu);
  expect(host.controller.setMode).toHaveBeenLastCalledWith('edit');
  host.controller.resume.mockClear();
  fireEvent.click(globalMenu);
  fireEvent.click(menu);
  expect(menu).toHaveFocus();
  expect(host.controller.resume).not.toHaveBeenCalled();
  fireEvent.click(globalMenu);
  expect(host.controller.resume).toHaveBeenCalledOnce();
  expect(host.controller.setMode).toHaveBeenLastCalledWith('play');
  expect(iframe).toHaveFocus();
  expect(container.querySelector('.game-screen.is-editing')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Open catalogue' }));
  await screen.findByTestId('catalogue-child');
  expect(setPlayMode).toHaveBeenLastCalledWith(false);
  const back = screen.getByRole('button', { name: 'Return to editor' });
  back.focus();
  fireEvent.click(back);
  await waitFor(() => expect(screen.queryByTestId('catalogue-child')).not.toBeInTheDocument());
  expect(setPlayMode).toHaveBeenLastCalledWith(true);
  expect(iframe).toHaveFocus();
}, 15_000);

it('keeps Play off while a placed thing is on its way', async () => {
  await openArena();
  let resolve!: (position: [number, number, number]) => void;
  host.controller.project.mockResolvedValueOnce([3, 0, 8]).mockReturnValueOnce(new Promise((done) => (resolve = done)));
  await placeBrute();
  await waitFor(() => expect(mode('Play')).toBeDisabled());
  await act(async () => resolve([3, 0, 8]));
  await waitFor(() => expect(mode('Play')).toBeEnabled());
  expect(sent()).toMatchObject({ phase: 'edit', layout: [brute] });
}, 15_000);

it('offers to close the arena again when its close fails', async () => {
  let receive!: (failure: Failure) => void;
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  host.controller.onArenaError.mockImplementationOnce((callback) => ((receive = callback), vi.fn()));
  host.controller.onArenaApplied.mockImplementationOnce((callback) => ((applied = callback), vi.fn()));
  let operation = 0;
  host.controller.editorArena.mockImplementation(({ phase }: { phase: string }) => `${phase}-${++operation}`);
  const lastId = () => host.controller.editorArena.mock.results.at(-1)!.value as string;
  await openArena();
  const room = await startRoom();
  act(() => room.fake.setState({ phase: 'playing', phaseAt: 2_000 }));
  await waitFor(() => expect(sent()).toMatchObject({ phase: 'close' }));
  act(() => receive({ phase: 'close', operationId: lastId(), message: 'restore failed' }));
  const retry = await screen.findByRole('button', { name: 'Retry arena close' });
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  fireEvent.click(retry);
  expect(retry).toBeDisabled();
  expect(sent()).toMatchObject({ phase: 'close' });
  act(() => applied({ phase: 'close', operationId: lastId() }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry arena close' })).toBeNull());
}, 15_000);

type Room = { fake: { setState(state: object): void; sent(): unknown[] } };
const startRoom = () =>
  waitFor(() => {
    const { room } = window.__ogmHost as OgmHost & { room?: Room };
    expect(room).toBeDefined();
    return room!;
  });

it('waits for the arena to close before it follows a room into play', async () => {
  let applied!: (result: { phase: 'reset' | 'close'; operationId: string }) => void;
  host.controller.onArenaApplied.mockImplementationOnce((callback) => ((applied = callback), vi.fn()));
  let operation = 0;
  host.controller.editorArena.mockImplementation(({ phase }: { phase: string }) => `${phase}-${++operation}`);
  const { container } = await openArena();
  let land!: (position: [number, number, number]) => void;
  host.controller.project.mockResolvedValueOnce([3, 0, 8]).mockReturnValueOnce(new Promise((done) => (land = done)));
  await placeBrute();
  const room = await startRoom();
  act(() => room.fake.setState({ phase: 'playing', phaseAt: 2_000 }));
  expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
  await act(async () => land([3, 0, 8]));
  await waitFor(() => expect(sent()).toMatchObject({ phase: 'close', layout: [brute] }));
  expect(container.querySelector('.game-screen.is-editing')).toBeVisible();
  act(() => applied({ phase: 'close', operationId: `close-${operation}` }));
  await waitFor(() => expect(container.querySelector('.game-screen.is-playing')).toBeVisible());
  expect(room.fake.sent()).not.toContainEqual(expect.objectContaining({ t: 'phase' }));
}, 15_000);

/* An action goes to the game while it edits, and a change is reset, not handed to an agent. */
it.each(['main', 'b_side'])(
  'runs an action and takes settings back on %s',
  async (branch) => {
    branchList.value = [{ id: 'b_side', name: 'side' }];
    const doc = (speed: number) => ({ schemaVersion: 1, globals: { 'enemy.speed': speed }, entities: {} });
    editorApi.getEditorBaseline.mockResolvedValue({
      ...{ rev: 4, buildId: 'build', doc: doc(1), overrides: [], released: true },
    });
    editorApi.getDesignSnapshot.mockResolvedValue({ rev: 4, buildId: 'build', doc: doc(4) });
    editorApi.getBuildDesign.mockResolvedValue({ rev: 0, buildId: 'build', doc: doc(1) });
    renderGame(`/g/game?v=${branch}&mode=edit`);
    await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
    const mix = { id: 'mix', label: 'Mix', kind: 'controls', controls: ['enemy.speed'] };
    const actions = [{ id: 'enemy.clear', label: 'Clear all' }];
    const fight = { id: 'fight', label: 'Fight', icon: 'swords-crossed', subcategories: [{ ...mix, actions }] };
    report({ manifest: { ...manifest, editorCategories: [fight] } });
    await waitFor(() => expect(document.getElementById('edit-chat')).toHaveClass('library-composer'));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all' }));
    expect(host.controller.editorAction).toHaveBeenCalledWith('enemy.clear');
    const ran = host.controller.editorAction.mock.invocationCallOrder.at(-1)!;
    const before = host.controller.setMode.mock.invocationCallOrder.filter((order) => order < ran).length;
    expect(host.controller.setMode.mock.calls[before - 1]).toEqual(['edit']);

    const save = screen.queryByRole('button', { name: 'Save as default' });
    expect(save !== null).toBe(branch === 'main');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Revert' })).toBeEnabled());
    if (save) {
      fireEvent.click(save);
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    const commands = [expect.objectContaining({ op: 'reset', control: 'enemy.speed' })];
    await waitFor(() =>
      expect(editorApi.postTransaction).toHaveBeenCalledWith(
        ...['game', branch, expect.objectContaining({ commands }), expect.any(AbortSignal)],
      ),
    );
    expect(fallbackAdmission.admitJob).not.toHaveBeenCalled();
  },
  15_000,
);
