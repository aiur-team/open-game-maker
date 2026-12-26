import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import {
  editorApi,
  host,
  music,
  press,
  readyPlayFrame,
  renderGame,
  roomOverride,
  session,
} from './GameScreen.test.fixture';

/* The pause menu is there from the first moment of a game (#3827), not only once it runs. */
const loadingMenu = () => screen.getByRole('dialog', { name: 'Game menu' });

beforeEach(() => localStorage.clear());

async function openWhileLoading(entry?: string) {
  renderGame(entry);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalled());
  await screen.findByText('Goblin Cellar');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  return loadingMenu();
}

it('leaves a game that is still loading', async () => {
  const menu = await openWhileLoading();
  expect(within(menu).getByRole('heading', { name: 'Goblin Cellar' })).toBeVisible();
  fireEvent.click(within(menu).getByRole('button', { name: 'Leave game' }));
  expect(await screen.findByRole('heading', { name: 'Games destination' })).toBeVisible();
});

/* Nobody has played yet, so nothing starts over: without its save the game would begin empty and overwrite it. */
it.each([
  ['the player’s save', '/g/game'],
  ['the moment of its link', '/g/game?build=build&snapshot=snap_3'],
])('starts a stuck load again, with %s', async (_, entry) => {
  const menu = await openWhileLoading(entry);
  const mounts = host.mountGameFrame.mock.calls.length;
  fireEvent.click(within(menu).getByRole('button', { name: 'Restart' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  expect(host.mountGameFrame.mock.lastCall?.[0]).toHaveProperty('startupRestore', expect.any(Function));
  expect(host.mountGameFrame.mock.lastCall?.[0]).not.toHaveProperty('restart');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps the progress of a tab the phone closed when a stuck load starts again', async () => {
  const [key, save] = ['ogm.away.player.["owner","game"]', { saveSchemaVersion: 1, data: { coins: 12 } }];
  const kept = JSON.stringify({ buildId: 'build', userId: 'owner', branch: 'main', save });
  sessionStorage.setItem(key, kept);
  renderGame();
  // The menu is open already: somebody who comes back finds his game paused.
  const restart = await screen.findByRole('button', { name: 'Restart' });
  const mounts = host.mountGameFrame.mock.calls.length;
  fireEvent.click(restart);
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  expect(sessionStorage.getItem(key)).toBe(kept);
  await expect(host.mountGameFrame.mock.lastCall?.[0]?.startupRestore?.({ saves: true })).resolves.toEqual(save);
});

it('goes to the editor before the game has loaded', async () => {
  const menu = await openWhileLoading();
  fireEvent.click(within(menu).getByRole('button', { name: 'Edit' }));
  await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('mode=edit'));
  expect(screen.queryByRole('dialog', { name: 'Game menu' })).toBeNull();
});

/* The menu closes with the handover, or it covers the lobby's Ready button (#3393). */
it('makes way for the lobby of a room somebody makes before the game has loaded', async () => {
  roomOverride.enabled = true;
  const created = {
    roomId: 'room-1',
    grant: 'memory-only',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
  };
  const invite = { url: 'https://maker.test/join/one', code: '0123' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => Response.json(url.includes('/invites') ? invite : created)),
  );
  const menu = await openWhileLoading('/g/game?mode=play');
  fireEvent.click(within(menu).getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('room=room-1'));
  expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull();
});

/* It came with the running game and pushed Settings and Sign out down. */
it('has the Invite row in More before the build is known', async () => {
  let load!: () => void;
  const design = editorApi.getDesignSnapshot.getMockImplementation()!;
  const loading = new Promise<void>((resolve) => (load = resolve));
  editorApi.getDesignSnapshot.mockImplementation(async (...args) => {
    await loading;
    return design(...args);
  });
  renderGame();
  await screen.findByText('Goblin Cellar');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  press('More');
  const rows = () =>
    within(screen.getByRole('dialog', { name: 'More' }))
      .getAllByRole('button')
      .map((row) => row.textContent);
  expect(screen.getByRole('button', { name: 'Invite' })).toBeDisabled();
  const before = rows();
  load();
  await readyPlayFrame();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Invite' })).toBeEnabled());
  expect(rows()).toEqual(before);
});

it('shows a player no Edit', async () => {
  session.capability = 'player';
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', canEdit: false });
  const menu = await openWhileLoading();
  expect(within(menu).queryByRole('button', { name: 'Edit' })).toBeNull();
});

it('keeps the game paused behind the open menu when it is ready', async () => {
  await openWhileLoading();
  await readyPlayFrame();
  expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Paused' })]);
  expect(host.controller.pause).toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  });
  expect(host.controller.resume).toHaveBeenCalled();
});

/* The panel used to fold up under the finger, and the keyboard went to Resume. */
it('leaves Sound open, and the keyboard on its slider, when the game is ready', async () => {
  const menu = await openWhileLoading();
  press('Sound');
  const slider = screen.getByRole('slider', { name: 'Music' });
  slider.focus();
  fireEvent.change(slider, { target: { value: '40' } });
  await readyPlayFrame();
  expect(screen.getAllByRole('dialog')).toEqual([menu]);
  expect(screen.getByRole('slider', { name: 'Music' })).toBe(slider);
  expect(slider).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Sound' })).toHaveAttribute('aria-expanded', 'true');
  await waitFor(() =>
    expect(host.controller.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ musicVolume: 0.4 })),
  );
});

it('shows every row of More from a menu that was open before the game was ready', async () => {
  await openWhileLoading();
  await readyPlayFrame();
  press('More');
  const more = screen.getByRole('dialog', { name: 'More' });
  expect(within(more).getByRole('button', { name: 'Controls' })).toBeVisible();
  expect(within(more).getByRole('button', { name: 'Back' })).toHaveFocus();
  press('Back');
  expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Paused' })]);
});

/* A page somebody has opened stays over the game that is ready meanwhile. */
it('tells the running game what is set on a page that is still open', async () => {
  await openWhileLoading();
  press('More', 'Accessibility');
  await readyPlayFrame();
  expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Accessibility' })]);
  fireEvent.click(screen.getByRole('switch', { name: 'Reduce motion' }));
  fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), { target: { value: '1.5' } });
  await waitFor(() =>
    expect(host.controller.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ reduceMotion: true, textScale: 1.5 }),
    ),
  );
});

it('asks for the options of a run only once the menu is closed', async () => {
  await openWhileLoading();
  press('More', 'Accessibility');
  await readyPlayFrame();
  const manifest = {
    ...{ id: 'game', sdk: '^1', title: 'Game', view: 'main', dimension: '2d', saves: false, tools: [], gizmos: {} },
    ...{ inputs: { actions: {} }, palette: { categories: [], items: [] }, overrides: { aliases: {}, retired: [] } },
    presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
    capabilities: [],
    gameOptions: [{ id: 'hints', label: 'Hints', kind: 'toggle', default: true }],
  };
  const runOptions = { title: 'Endless', options: ['hints'] };
  act(() =>
    host.mountGameFrame.mock.calls.at(-1)![0]!.onState!({ bridgeState: 'ready', dropped: 0, manifest, runOptions }),
  );
  const back = screen.getByRole('button', { name: 'Back' });
  expect(back).toHaveFocus();
  expect(screen.queryByRole('dialog', { name: 'Endless' })).toBeNull();
  press('Back', 'Back', 'Resume');
  expect(await screen.findByRole('dialog', { name: 'Endless' })).toBeVisible();
});

it('silences the loading music with Mute', async () => {
  await openWhileLoading();
  await waitFor(() => expect(music.set.mock.lastCall?.[0]).toBe('loading'));
  press('Sound', 'Mute');
  await waitFor(() => expect(music.set.mock.lastCall?.[0]).toBe('off'));
  press('Mute');
  await waitFor(() => expect(music.set.mock.lastCall?.[0]).toBe('loading'));
});

it('opens no play menu before it is clear whether the editor opens', async () => {
  session.attested = false;
  renderGame('/g/game?mode=edit');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
