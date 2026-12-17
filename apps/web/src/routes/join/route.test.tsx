import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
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

function jwt(exp: number): string {
  const payload = btoa(JSON.stringify({ exp })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `header.${payload}.signature`;
}

function liveGrantExpiry(): number {
  return Math.floor(Date.now() / 1000) + 10 * 60;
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

function Reopen() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <button type="button" onClick={() => void navigate(`${location.pathname}${location.search}`)}>
      reopen
    </button>
  );
}

function renderJoin(path = '/join/invite-token') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/join/:inviteToken?"
          element={
            <>
              <JoinScreen />
              <Reopen />
            </>
          }
        />
        <Route path="/signin" element={<Location />} />
        <Route path="/" element={<Location />} />
        <Route path="/g/:gameId" element={<Location />} />
      </Routes>
    </MemoryRouter>,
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
    const expiresAt = liveGrantExpiry();
    expect(expiresAt * 1000).toBeGreaterThan(Date.now());
    mockedApi.mockResolvedValue({
      roomId: 'room-1',
      grant: jwt(expiresAt),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'https://api.example.test/ws/rooms',
    });

    renderJoin();
    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play');

    expect(mockedApi).toHaveBeenCalledWith('/join/invite-token');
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
      grant: jwt(liveGrantExpiry()),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'wss://rooms.test',
    });
    renderJoin('/join/invite-token?test');
    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play&test=');
  });

  it.each([
    ['0123', '0123'],
    [`${window.location.origin}/join/invite-token`, 'invite-token'],
  ])('takes a submitted %s straight to the same room as the invitation URL', async (value, reference) => {
    mockedApi.mockResolvedValue({
      roomId: 'room-1',
      grant: jwt(liveGrantExpiry()),
      pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
      roomsUrl: 'wss://rooms.test',
    });
    renderJoin('/join');
    fireEvent.change(screen.getByRole('textbox', { name: 'Room code or invite link' }), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));

    await screen.findByText('/g/game-1?v=branch-1&room=room-1&mode=play');
    expect(mockedApi).toHaveBeenCalledWith(`/join/${reference}`);
  });

  // A play invitation's mail link is /join/<token>; accepting it opens the game it grants.
  it('opens the game after accepting a play invitation', async () => {
    mockedApi.mockResolvedValue({ kind: 'play', gameId: 'game-1' });
    renderJoin();
    await screen.findByText('/g/game-1');
  });

  it('sends an unauthenticated visitor to sign in with the join path preserved', async () => {
    session.current = { data: null, isPending: false };
    renderJoin();

    await screen.findByText('/signin?next=%2Fjoin%2Finvite-token');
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
    [new ApiError(403, { error: 'friends_not_allowed' }), 'Not allowed'],
    [new TypeError('offline'), 'Could not join right now'],
  ])('renders a stable join failure for %s', async (error, message) => {
    mockedApi.mockRejectedValue(error);
    renderJoin();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(message));
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['reopen']);
  });

  it('retries the join when the same invitation is reopened after a failure', async () => {
    mockedApi.mockRejectedValueOnce(new TypeError('offline'));
    mockedApi.mockResolvedValueOnce({ kind: 'play', gameId: 'game-1' });
    renderJoin();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Could not join right now'));

    fireEvent.click(screen.getByRole('button', { name: 'reopen' }));
    await screen.findByText('/g/game-1');
    expect(mockedApi).toHaveBeenCalledTimes(2);
  });

  it('retries the join when the same invitation is reopened while the first join is stalled', async () => {
    mockedApi.mockReturnValueOnce(new Promise(() => undefined));
    mockedApi.mockResolvedValueOnce({ kind: 'play', gameId: 'game-1' });
    renderJoin();
    await waitFor(() => expect(mockedApi).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'reopen' }));
    await screen.findByText('/g/game-1');
    expect(mockedApi).toHaveBeenCalledTimes(2);
  });
});
