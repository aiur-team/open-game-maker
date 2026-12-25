import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../lib/api/client';
import { clearRoomGrant, roomGrantState } from './grant-store';
import { JoinScreen } from './route';

const session = vi.hoisted(() => ({
  current: { data: { user: { id: 'u-player' } } as object | null, isPending: false },
}));

vi.mock('../../lib/api/session', () => ({ useSession: () => session.current }));
vi.mock('../../lib/api/client', async (original) => {
  const actual = await original<typeof import('../../lib/api/client')>();
  return { ...actual, api: vi.fn() };
});

const mockedApi = vi.mocked(api);
const queries = new QueryClient();
function jwt(exp = Math.floor(Date.now() / 1000) + 10 * 60): string {
  expect(exp * 1000).toBeGreaterThan(Date.now());
  const payload = btoa(JSON.stringify({ exp })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `header.${payload}.signature`;
}

function Location() {
  const location = useLocation();
  return (
    <>
      <output>{`${location.pathname}${location.search}`}</output>
      <output data-testid="location-state">{JSON.stringify(location.state)}</output>
    </>
  );
}

function renderJoin(path = '/join/invite-token') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/join/:inviteToken?" element={<JoinScreen />} />
        <Route path="/:slug/join/:inviteToken" element={<JoinScreen />} />
        <Route path="/signin" element={<Location />} />
        <Route path="/" element={<Location />} />
        <Route path="/g/:gameId" element={<Location />} />
      </Routes>
    </MemoryRouter>,
    { wrapper: ({ children }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider> },
  );
}

describe('JoinScreen', () => {
  beforeEach(() => {
    session.current = { data: { user: { id: 'u-player' } }, isPending: false };
    mockedApi.mockReset();
    localStorage.clear();
    act(() => clearRoomGrant());
  });

  afterEach(() => cleanup());

  it('accepts the invitation, keeps the grant in memory, and enters the game', async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 10 * 60;
    mockedApi.mockResolvedValue({
      roomId: 'room-1',
      grant: jwt(expiresAt),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'https://api.example.test/ws/rooms',
    });

    renderJoin();
    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play');

    expect(mockedApi).toHaveBeenCalledWith('/join/invite-token', expect.anything());
    expect(screen.getByTestId('location-state')).toHaveTextContent('{"joinedRoom":"room-1"}');
    expect(localStorage).toHaveLength(0);
    expect(roomGrantState()).toEqual({
      roomId: 'room-1',
      grant: expect.any(String),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'https://api.example.test/ws/rooms',
      expiresAt: expiresAt * 1000,
    });
  });

  it('preserves explicit test mode when following an invitation', async () => {
    mockedApi.mockResolvedValue({
      roomId: 'room-1',
      grant: jwt(),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'wss://rooms.test',
    });
    renderJoin('/join/invite-token?test');
    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play&test=');
  });

  it.each([
    ['0123', '0123'],
    ['12BC34', '12bc34'],
    [' 12b-c3o ', '12bc30'],
    [`${window.location.origin}/castle-game/join/12bc34`, '12bc34'],
    [`${window.location.origin}/join/invite-token`, 'invite-token'],
  ])('takes a submitted %s straight to the same room as the invitation URL', async (value, reference) => {
    mockedApi.mockResolvedValue({
      roomId: 'room-1',
      grant: jwt(),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'wss://rooms.test',
    });
    renderJoin('/join');
    fireEvent.change(screen.getByRole('textbox', { name: 'Room code or invite link' }), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));

    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play');
    expect(mockedApi).toHaveBeenCalledWith(`/join/${reference}`, expect.anything());
  });

  // A play invitation's mail link is /join/<token>; accepting it opens the game it grants.
  it('opens the game after accepting a play invitation', async () => {
    mockedApi.mockResolvedValue({ kind: 'play', gameId: 'game-1' });
    renderJoin();
    await screen.findByText('/g/game-1');
  });

  it("opens a room's own link", async () => {
    mockedApi.mockResolvedValue({
      roomId: 'room-1',
      grant: jwt(),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'wss://rooms.test',
    });
    renderJoin('/castle-game/join/12bc34');
    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play');
    expect(mockedApi).toHaveBeenCalledWith('/join/12bc34', expect.anything());
  });

  it.each([
    ['/join/invite-token', '/signin?next=%2Fjoin%2Finvite-token'],
    ['/castle-game/join/12bc34', '/signin?next=%2Fcastle-game%2Fjoin%2F12bc34'],
  ])('sends an unauthenticated visitor of %s to sign in and keeps the path', async (path, signIn) => {
    session.current = { data: null, isPending: false };
    renderJoin(path);

    await screen.findByText(signIn);
    expect(mockedApi).not.toHaveBeenCalled();
  });

  it('waits for session loading before choosing the join path', async () => {
    session.current = { data: null, isPending: true };
    renderJoin();

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(mockedApi).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError(410, { error: 'invite_gone' }), 'Link expired or already used'],
    [new ApiError(410, { error: 'room_ended' }), 'Room ended'],
    [new ApiError(403, { error: 'private_game' }), 'Not allowed'],
    [new ApiError(404, { error: 'not_found' }), 'Could not join right now'],
  ])('says %s in the card that takes another code or link', async (error, message) => {
    mockedApi.mockRejectedValue(error);
    renderJoin();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(message));
    expect(screen.getByRole('button', { name: 'Join room' })).toBeEnabled();
  });
});

it('says what it takes when the text is neither a code nor a link', async () => {
  mockedApi.mockReset();
  renderJoin('/join');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '12ab' } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Enter a room code or invite link');
  expect(mockedApi).not.toHaveBeenCalled();
});
