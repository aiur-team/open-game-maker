import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { editorApi, host, readyPlayFrame, renderGame, roomOverride, session } from './GameScreen.test.fixture';

/* The pause menu is there from the first moment of a game (#3827), not only once it runs. */
const loadingMenu = () => screen.getByRole('dialog', { name: 'Game menu' });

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

it('starts a stuck load again', async () => {
  const menu = await openWhileLoading();
  const mounts = host.mountGameFrame.mock.calls.length;
  fireEvent.click(within(menu).getByRole('button', { name: 'Restart' }));
  await waitFor(() => expect(host.mountGameFrame).toHaveBeenCalledTimes(mounts + 1));
  expect(screen.queryByRole('dialog')).toBeNull();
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

it('shows a player no Edit', async () => {
  session.capability = 'player';
  editorApi.getGame.mockResolvedValue({ id: 'game', title: 'Goblin Cellar', ownerId: 'other', canEdit: false });
  const menu = await openWhileLoading();
  expect(within(menu).queryByRole('button', { name: 'Edit' })).toBeNull();
});

it('keeps the game paused behind the open menu when it is ready', async () => {
  await openWhileLoading();
  await readyPlayFrame();
  expect(await screen.findByRole('dialog', { name: 'Paused' })).toBeVisible();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(host.controller.pause).toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  });
  expect(host.controller.resume).toHaveBeenCalled();
});

it('opens no play menu before it is clear whether the editor opens', async () => {
  session.attested = false;
  renderGame('/g/game?mode=edit');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
