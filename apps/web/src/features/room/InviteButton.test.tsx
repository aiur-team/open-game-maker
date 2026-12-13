import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { shareInvite } from './share';
import { InviteButton } from './InviteButton';

vi.mock('../../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../../lib/notify/slice', () => ({ pushToast: vi.fn() }));
vi.mock('./share', () => ({ shareInvite: vi.fn() }));

const mockedApi = vi.mocked(api);
const mockedToast = vi.mocked(pushToast);
const mockedShare = vi.mocked(shareInvite);

beforeEach(() => {
  mockedApi.mockReset();
  mockedToast.mockReset();
  mockedShare.mockReset();
  mockedShare.mockResolvedValue({ method: 'copy' });
});

afterEach(() => cleanup());

it('reports room creation failures and restores the control', async () => {
  mockedApi.mockRejectedValueOnce(new Error('offline'));
  render(<InviteButton branchId="main" buildId="build" gameId="game" />);

  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));

  await waitFor(() => expect(mockedToast).toHaveBeenCalledWith('Could not share invite'));
  expect(screen.getByRole('button', { name: 'Invite' })).toBeEnabled();
});

it('creates a per-seat room when the game declares per-seat authority', async () => {
  mockedApi.mockResolvedValueOnce({ roomId: 'room-1', grant: 'grant', pin: {}, roomsUrl: 'ws://rooms.test' });
  mockedApi.mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  render(<InviteButton branchId="main" buildId="build" gameId="game" authorityMode="per-seat" />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() =>
    expect(mockedApi).toHaveBeenCalledWith(
      '/games/game/rooms',
      expect.objectContaining({
        json: expect.objectContaining({ mode: 'per-seat' }),
      }),
    ),
  );
});

it('reports share failures after creating the invite', async () => {
  mockedApi
    .mockResolvedValueOnce({
      roomId: 'room-1',
      grant: 'memory-only',
      pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
      roomsUrl: 'wss://rooms.test',
    })
    .mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  mockedShare.mockRejectedValueOnce(new Error('share unavailable'));
  render(<InviteButton branchId="main" buildId="build" gameId="game" />);

  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Share link' }));

  await waitFor(() => expect(mockedToast).toHaveBeenCalledWith('Could not share invite'));
  expect(screen.queryByText('Copied')).not.toBeInTheDocument();
});

it('shows the room code and shares the URL from a separate user gesture', async () => {
  const created = {
    roomId: 'room-1',
    grant: 'memory-only',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
  };
  mockedApi.mockResolvedValueOnce(created).mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  const onRoomCreated = vi.fn();
  render(<InviteButton branchId="main" buildId="build" gameId="game" onRoomCreated={onRoomCreated} />);

  const invite = screen.getByRole('button', { name: 'Invite' });
  expect(invite).toHaveClass('ogm-glass-orb');
  fireEvent.click(invite);
  expect(await screen.findByText('0123')).toBeVisible();
  expect(mockedShare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
  await screen.findByText('Copied');

  expect(mockedApi).toHaveBeenCalledWith('/games/game/rooms', {
    method: 'POST',
    json: { branchId: 'main', buildId: 'build', maxPlayers: 4, protocol: 2, initialPhase: 'playing' },
  });
  expect(mockedApi).toHaveBeenCalledWith('/rooms/room-1/invites', { method: 'POST', json: {} });
  expect(mockedShare).toHaveBeenCalledWith('https://maker.test/join/one');
  expect(onRoomCreated).toHaveBeenCalledWith(created);
});

it('creates a fresh room after the mounted control leaves its old room', async () => {
  const props = { branchId: 'main', buildId: 'build', gameId: 'game' };
  const { rerender } = render(<InviteButton {...props} roomId="old-room" />);
  rerender(<InviteButton {...props} />);
  mockedApi
    .mockResolvedValueOnce({ roomId: 'new-room' })
    .mockResolvedValueOnce({ url: 'https://maker.test/join/two', code: '1586' });

  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));

  expect(await screen.findByText('1586')).toBeVisible();
  expect(mockedApi.mock.calls.map(([path]) => path)).toEqual(['/games/game/rooms', '/rooms/new-room/invites']);
});
