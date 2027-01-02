import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { RoomSessionSnapshot } from './session';
import { playsWithOthers, RoomLayer, roomLobby } from './RoomLayer';
import { fakeSession } from './testing/fake-session';

vi.mock('../../lib/api/client', () => ({ api: vi.fn().mockRejectedValue(new Error('offline')) }));

const watcher: RoomSessionSnapshot = {
  status: 'connected',
  you: { userId: 'watcher', playerIndex: 1, sessionId: 'watcher-session' },
  role: 'peer',
  ownerId: 'owner',
  phase: 'editing',
  phaseAt: 1_000,
  lastRev: 5,
  members: {
    owner: {
      userId: 'owner',
      name: 'Kim',
      role: 'owner',
      playerIndex: 0,
      connected: true,
      sessions: ['owner-session'],
    },
  },
  presence: { selection: ['e-1'], privateMode: false },
  pin: { gameId: 'game', branchId: 'branch-1', buildId: 'build' },
};

function renderLayer(snapshot: RoomSessionSnapshot, onMode = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    onMode,
    ...render(
      <QueryClientProvider client={client}>
        <RoomLayer
          gameTitle="Goblin Cellar"
          camera="follow"
          onCamera={vi.fn()}
          onLeave={vi.fn()}
          onMode={onMode}
          onSelection={vi.fn()}
          snapshot={snapshot}
        />
      </QueryClientProvider>,
    ),
  };
}

it('shows watcher state with a branch-id fallback and follows room phases', async () => {
  const rendered = renderLayer(watcher);

  expect(screen.getByLabelText('Room status')).toHaveTextContent('branch-1');
  await waitFor(() => expect(rendered.onMode).toHaveBeenCalledWith('edit'));

  rendered.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <RoomLayer
        gameTitle="Goblin Cellar"
        camera="follow"
        onCamera={vi.fn()}
        onLeave={vi.fn()}
        onMode={rendered.onMode}
        onSelection={vi.fn()}
        snapshot={{ ...watcher, phase: 'playing' }}
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(rendered.onMode).toHaveBeenCalledWith('play'));
  expect(screen.queryByLabelText('Room status')).not.toBeInTheDocument();
});

/* #3865: the app's lobby covered the whole game, so a guest never saw the lobby that Blobs has itself. */
it.each([
  ['a room link', { joinedRoom: 'room-1' }, {}, 'app'],
  ['a room link, before the API has answered', { joinedRoom: 'room-1' }, undefined, 'app'],
  ['a room link into a game with its own lobby', { joinedRoom: 'room-1' }, { lobbyInGame: true }, 'game'],
  ['the game with its own lobby', null, { lobbyInGame: true }, 'game'],
  ['the game', null, {}, undefined],
  ['a link to an earlier room', { joinedRoom: 'room-0' }, {}, undefined],
])('knows who shows the lobby to a player who came by %s', (_, state, game, lobby) => {
  expect(roomLobby('room-1', state, game)).toBe(lobby);
});

/* #3992: the editor took the whole match along, and nobody could start the next one. */
it.each([
  ['a friend plays in it', {}, {}, true],
  ['the friend is away, and the match waits for him', { connected: false }, {}, true],
  ['the friend has given up his seat', { forfeited: true }, {}, false],
  ['nobody else has a seat', { userId: '' }, {}, false],
  ['it is over', {}, { running: false }, false],
  ['the room was opened from the editor', {}, { initialPhase: 'editing' }, false],
  ['one page runs the game for everybody', {}, { authority: 'host' }, false],
])('keeps a player out of the editor during a match: %s', (_case, friend, other, kept) => {
  type Room = { running?: boolean; initialPhase?: 'editing' | 'playing'; authority?: string };
  const { running = true, initialPhase = 'playing', authority = 'per-seat' } = other as Room;
  const seat = { name: '', team: 0, connected: true, ready: true, forfeited: false, spectator: false };
  const seats = [
    { ...seat, seat: 0, userId: 'watcher' },
    { ...seat, seat: 1, userId: 'friend', ...friend },
  ];
  const snapshot = { ...watcher, matchLobby: { seats, hasStarted: true, running } };
  expect(playsWithOthers(snapshot, { initialPhase }, { net: { authority } })).toBe(kept);
});

it.each([
  [{ status: 'reconnecting' }, 'Reconnecting…'],
  [{ status: 'rejected', rejection: { code: 'GRANT_EXPIRED' } }, 'Ask for a new link'],
] as const)('says over a game with its own lobby that the room is gone: %j', (gone, message) => {
  const { unmount } = renderLayer({ ...watcher, phase: 'playing' });
  expect(document.querySelector('.room-entry')).not.toBeInTheDocument();
  unmount();
  renderLayer({ ...watcher, phase: 'playing', ...gone });
  expect(screen.getByRole('status')).toHaveTextContent(message);
});

/* open-games #1528: a guest who connected before the creator left a ready room that nobody could start. */
it('gives Start to the first live seat, which is the only one the room takes it from, creator or not', () => {
  const seat = (index: number, userId: string, connected = true) => ({
    seat: index,
    userId,
    name: userId,
    team: 0,
    connected,
    ready: true,
    forfeited: false,
    spectator: false,
  });
  const startFor = (userId: string, role: 'host' | 'peer', seats: ReturnType<typeof seat>[]) => {
    const session = fakeSession();
    const you = {
      userId,
      playerIndex: seats.findIndex((row) => row.userId === userId),
      sessionId: `${userId}-session`,
    };
    const { unmount } = render(
      <QueryClientProvider client={new QueryClient()}>
        <RoomLayer
          camera="follow"
          showLobby
          gameTitle="Goblin Cellar"
          onCamera={vi.fn()}
          onLeave={vi.fn()}
          onMode={vi.fn()}
          onSelection={vi.fn()}
          session={session}
          snapshot={{ ...watcher, phase: 'playing', role, you, matchLobby: { seats, hasStarted: false } }}
        />
      </QueryClientProvider>,
    );
    const start = screen.queryByRole('button', { name: 'Start' });
    if (start) fireEvent.click(start);
    unmount();
    return session.sent();
  };
  const guestFirst = [seat(0, 'watcher'), seat(1, 'owner')];
  expect(startFor('watcher', 'peer', guestFirst)).toEqual([{ t: 'net.start.request' }]);
  expect(startFor('owner', 'host', guestFirst)).toEqual([]);
  expect(startFor('owner', 'host', [seat(0, 'watcher', false), seat(1, 'owner')])).toEqual([
    { t: 'net.start.request' },
  ]);
});

it('lets an invitee ready up in the room until the scheduled match takes over', () => {
  const client = new QueryClient();
  const session = fakeSession();
  const leave = vi.fn();
  const hostSeat = {
    seat: 0,
    userId: 'owner',
    name: 'Kim',
    team: 0,
    connected: true,
    ready: false,
    forfeited: false,
    spectator: false,
  };
  const guestSeat = { ...hostSeat, seat: 1, userId: 'watcher', name: 'Sam' };
  const show = (showLobby: boolean, hasStarted: boolean, ready = false, asHost = false) => (
    <QueryClientProvider client={client}>
      <RoomLayer
        camera="follow"
        showLobby={showLobby}
        gameTitle="Goblin Cellar"
        onCamera={vi.fn()}
        onLeave={leave}
        onMode={vi.fn()}
        onSelection={vi.fn()}
        session={session}
        snapshot={{
          ...watcher,
          phase: 'playing',
          ...(asHost
            ? {
                role: 'host',
                you: { userId: 'owner', playerIndex: 0, sessionId: 'owner-session' },
              }
            : {}),
          matchLobby: {
            seats: [
              { ...hostSeat, ready: asHost },
              { ...guestSeat, ready },
            ],
            hasStarted,
          },
        }}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(show(false, false));
  expect(screen.queryByRole('region', { name: 'Goblin Cellar room' })).not.toBeInTheDocument();

  rerender(show(true, false));
  const room = within(screen.getByRole('region', { name: 'Goblin Cellar room' }));
  expect(room.getByRole('list', { name: 'Players' })).toHaveTextContent('Kim');
  expect(room.getByRole('list', { name: 'Players' })).toHaveTextContent('Sam');
  const ready = room.getByRole('button', { name: 'Ready' });
  expect(room.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
  expect(ready).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(ready);
  expect(session.sent()).toEqual([{ t: 'net.ready', ready: true }]);

  rerender(show(true, false, true));
  expect(ready).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(ready);
  expect(session.sent().at(-1)).toEqual({ t: 'net.ready', ready: false });
  fireEvent.click(room.getByRole('button', { name: 'Exit' }));
  expect(leave).toHaveBeenCalledOnce();

  rerender(show(true, true));
  expect(screen.queryByRole('region', { name: 'Goblin Cellar room' })).not.toBeInTheDocument();

  rerender(show(false, false, true, true));
  expect(screen.queryByRole('region', { name: 'Goblin Cellar room' })).not.toBeInTheDocument();
  rerender(show(true, false, false, true));
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
  rerender(show(true, false, true, true));
  const start = screen.getByRole('button', { name: 'Start' });
  expect(start).toBeEnabled();
  fireEvent.click(start);
  expect(session.sent().at(-1)).toEqual({ t: 'net.start.request' });
});

it('keeps Start off until the game has the players it needs', () => {
  const seat = (index: number, userId: string) => ({
    seat: index,
    userId,
    name: userId,
    team: 0,
    connected: true,
    ready: true,
    forfeited: false,
    spectator: false,
  });
  const panel = (minPlayers: number, seats: ReturnType<typeof seat>[]) => (
    <QueryClientProvider client={new QueryClient()}>
      <RoomLayer
        camera="follow"
        showLobby
        minPlayers={minPlayers}
        gameTitle="Goblin Cellar"
        onCamera={vi.fn()}
        onLeave={vi.fn()}
        onMode={vi.fn()}
        onSelection={vi.fn()}
        session={fakeSession()}
        snapshot={{
          ...watcher,
          phase: 'playing',
          role: 'host',
          you: { userId: 'owner', playerIndex: 0, sessionId: 'owner-session' },
          matchLobby: { seats, hasStarted: false },
        }}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(panel(2, [seat(0, 'owner')]));
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Start' })).toHaveAttribute('title', 'Needs 2 players');
  rerender(panel(2, [seat(0, 'owner'), seat(1, 'guest')]));
  expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
  rerender(panel(1, [seat(0, 'owner')]));
  expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
});

it('keeps the editor out of a running match that goes on without a player', () => {
  const seats = ['u1', 'u2'].map((userId, seat) => ({ seat, userId, name: userId, team: 0, connected: true }));
  const matchLobby = {
    hasStarted: true,
    running: true,
    seats: seats.map((seat) => ({ ...seat, ready: true, forfeited: false, spectator: false })),
  };
  const snapshot = { ...watcher, matchLobby };
  const net = { authority: 'host', whenPlayerAway: 'play-on' };
  expect(playsWithOthers(snapshot, { initialPhase: 'playing' }, { net })).toBe(true);
  expect(playsWithOthers(snapshot, { initialPhase: 'playing' }, { net: { authority: 'host' } })).toBe(false);
});

it('tells a player whose own line went quiet in a match that it reconnects, and says nothing outside a match', () => {
  const inMatch = (running: boolean) =>
    renderLayer({
      ...watcher,
      phase: 'playing',
      quiet: true,
      matchWaiting: [0],
      matchLobby: { seats: [], hasStarted: true, running },
    });
  const match = inMatch(true);
  expect(screen.getByRole('status')).toHaveTextContent('Reconnecting…');
  match.unmount();
  inMatch(false);
  expect(screen.queryByText('Reconnecting…')).toBeNull();
});
