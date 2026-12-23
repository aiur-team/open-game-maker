import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';

import { storeRoomGrant } from '../join/grant-store';
import { readyPlayFrame, renderGame, roomOverride } from './GameScreen.test.fixture';

const seat = (index: number, userId: string) => ({
  ...{ seat: index, userId, name: userId, team: 0, connected: true, ready: true, forfeited: false, spectator: false },
});
const players = [seat(0, 'owner'), seat(1, 'friend')];
const inRoom = (running: boolean, seats = players) =>
  act(() =>
    roomOverride.setRoom({
      role: 'host',
      you: { userId: 'owner', playerIndex: 0, sessionId: 'owner-session' },
      matchLobby: { seats, hasStarted: true, running },
    }),
  );

/** The host of a room in a game whose pages all wait for each other. */
async function openMenu(initialPhase: 'editing' | 'playing') {
  storeRoomGrant({
    roomId: 'room-1',
    grant: 'memory-only',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
    initialPhase,
  });
  renderGame('/g/game?mode=play&room=room-1');
  await readyPlayFrame(undefined, false, [], true, { net: { authority: 'per-seat' } });
  inRoom(true);
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
}

beforeEach(() => {
  roomOverride.enabled = true;
});

it('has no way into the editor while others play with him, and has it back when they do not', async () => {
  await openMenu('playing');
  // In the pause panel a screen reader hears why. The menu's own list has the plain name.
  expect(screen.getByRole('button', { name: 'Edit, after the match' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeDisabled();
  // Where the chat about a game is not private, this one goes to the editor, too.
  fireEvent.click(screen.getByRole('button', { name: 'Ask for a change' }));
  await act(async () => {});
  expect(roomOverride.session.send).not.toHaveBeenCalledWith({ t: 'phase', to: 'editing' });
  expect(screen.getByTestId('location-search')).toHaveTextContent('mode=play');

  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  inRoom(true, [players[0]!, { ...players[1]!, forfeited: true }]);
  for (const edit of screen.getAllByRole('button', { name: 'Edit' })) expect(edit).toBeEnabled();
  inRoom(true);
  expect(screen.getByRole('button', { name: 'Edit, after the match' })).toBeDisabled();
  inRoom(false);
  for (const edit of screen.getAllByRole('button', { name: 'Edit' })) expect(edit).toBeEnabled();
});

it('goes to the editor with everybody from a match in a room that was opened there', async () => {
  await openMenu('editing');
  for (const edit of screen.getAllByRole('button', { name: 'Edit' })) expect(edit).toBeEnabled();
  fireEvent.click(screen.getAllByRole('button', { name: 'Edit' }).at(-1)!);
  await act(async () => {});
  expect(roomOverride.session.send).toHaveBeenCalledWith({ t: 'phase', to: 'editing' });
});
