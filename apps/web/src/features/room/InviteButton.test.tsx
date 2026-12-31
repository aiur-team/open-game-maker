import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '../../lib/api/client';
import { pushToast } from '../../lib/notify/slice';
import { shareInvite } from './share';
import { InviteButton, type PendingRoomInvite } from './InviteButton';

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
  render(<InviteButton branchId="main" buildId="build" gameId="game" identityScope="test-owner" />);

  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));

  await waitFor(() => expect(mockedToast).toHaveBeenCalledWith('Could not share invite'));
  expect(screen.getByRole('button', { name: 'Invite' })).toBeEnabled();
});

it('creates a per-seat room when the game declares per-seat authority', async () => {
  mockedApi.mockResolvedValueOnce({ roomId: 'room-1', grant: 'grant', pin: {}, roomsUrl: 'ws://rooms.test' });
  mockedApi.mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  render(
    <InviteButton branchId="main" buildId="build" gameId="game" identityScope="test-owner" authorityMode="per-seat" />,
  );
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
  render(<InviteButton branchId="main" buildId="build" gameId="game" identityScope="test-owner" />);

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
  render(
    <InviteButton
      branchId="main"
      buildId="build"
      gameId="game"
      identityScope="test-owner"
      onRoomCreated={onRoomCreated}
    />,
  );

  const invite = screen.getByRole('button', { name: 'Invite' });
  expect(invite).toHaveClass('ogm-glass-menu-item');
  fireEvent.click(invite);
  expect(await screen.findByText('0123')).toBeVisible();
  expect(mockedShare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
  await screen.findByText('Copied');

  expect(mockedApi).toHaveBeenCalledWith('/games/game/rooms', {
    method: 'POST',
    json: { branchId: 'main', buildId: 'build', maxPlayers: 4, protocol: 2, initialPhase: 'playing' },
  });
  expect(mockedApi).toHaveBeenCalledWith('/rooms/room-1/invites?link=short', { method: 'POST', json: {} });
  expect(mockedShare).toHaveBeenCalledWith('https://maker.test/join/one');
  expect(onRoomCreated).toHaveBeenCalledWith(created, expect.any(Function));
});

it('keeps the link open until it is closed, while the page connects to the new room or loses it for a moment', async () => {
  mockedApi
    .mockResolvedValueOnce({ roomId: 'room-1', grant: 'memory-only', pin: {}, roomsUrl: 'wss://rooms.test' })
    .mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  const props = { branchId: 'main', buildId: 'build', gameId: 'game', identityScope: 'account-a/room-1' };
  const view = render(<InviteButton {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  const code = await screen.findByText('0123');

  view.rerender(<InviteButton {...props} roomId="room-1" maxPlayers={2} />);
  expect(code).toBeVisible();
  view.rerender(<InviteButton {...props} />);
  view.rerender(<InviteButton {...props} roomId="room-1" maxPlayers={2} />);
  expect(code).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
});

it('takes the link away when the account or the room changes', async () => {
  mockedApi
    .mockResolvedValueOnce({ roomId: 'room-1', grant: 'memory-only', pin: {}, roomsUrl: 'wss://rooms.test' })
    .mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  const props = { branchId: 'main', buildId: 'build', gameId: 'game' };
  const view = render(<InviteButton {...props} identityScope="account-a/room-1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await screen.findByText('0123');

  view.rerender(<InviteButton {...props} identityScope="account-b/room-1" />);
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
});

it('creates a fresh room after the mounted control leaves its old room', async () => {
  const props = { branchId: 'main', buildId: 'build', gameId: 'game', identityScope: 'test-owner' };
  const { rerender } = render(<InviteButton {...props} roomId="old-room" />);
  rerender(<InviteButton {...props} />);
  mockedApi
    .mockResolvedValueOnce({ roomId: 'new-room' })
    .mockResolvedValueOnce({ url: 'https://maker.test/join/two', code: '1586' });

  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));

  expect(await screen.findByText('1586')).toBeVisible();
  expect(mockedApi.mock.calls.map(([path]) => path)).toEqual([
    '/games/game/rooms',
    '/rooms/new-room/invites?link=short',
  ]);
});

it('keeps a newly created room for retry when the final checkpoint fails', async () => {
  const created = {
    roomId: 'room-1',
    grant: 'memory-only',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
  };
  mockedApi.mockResolvedValueOnce(created).mockResolvedValueOnce({ url: 'https://maker.test/join/one', code: '0123' });
  let finish!: (saved: boolean) => void;
  const onRoomCreated = vi
    .fn()
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    .mockResolvedValueOnce(true);
  const pendingRoom: { current: PendingRoomInvite | undefined } = { current: undefined };
  const props = {
    branchId: 'main',
    buildId: 'build',
    gameId: 'game',
    identityScope: 'test-owner',
    onRoomCreated,
    pendingRoom,
  };
  const view = render(<InviteButton {...props} />);

  const invite = screen.getByRole('button', { name: 'Invite' });
  fireEvent.click(invite);
  await waitFor(() => expect(onRoomCreated).toHaveBeenCalledWith(created, expect.any(Function)));
  expect(invite).toBeDisabled();
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
  await act(async () => finish(false));
  await waitFor(() => expect(invite).toBeEnabled());
  expect(screen.queryByText('0123')).not.toBeInTheDocument();
  view.unmount();
  render(<InviteButton {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  expect(await screen.findByText('0123')).toBeVisible();
  expect(onRoomCreated).toHaveBeenCalledTimes(2);
  expect(mockedApi.mock.calls.map(([path]) => path)).toEqual(['/games/game/rooms', '/rooms/room-1/invites?link=short']);
});

it('does not reuse another account’s pending room or invitation', async () => {
  const roomA = { roomId: 'room-a', grant: 'grant-a', pin: {}, roomsUrl: 'wss://rooms.test' };
  const roomB = { roomId: 'room-b', grant: 'grant-b', pin: {}, roomsUrl: 'wss://rooms.test' };
  mockedApi
    .mockResolvedValueOnce(roomA)
    .mockResolvedValueOnce({ url: 'https://maker.test/join/a', code: '1111' })
    .mockResolvedValueOnce(roomB)
    .mockResolvedValueOnce({ url: 'https://maker.test/join/b', code: '2222' });
  const onRoomCreated = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const pendingRoom: { current: PendingRoomInvite | undefined } = { current: undefined };
  const props = { branchId: 'main', buildId: 'build', gameId: 'game', onRoomCreated, pendingRoom };
  const view = render(<InviteButton {...props} identityScope="account-a/session-a" />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(onRoomCreated).toHaveBeenCalledWith(roomA, expect.any(Function)));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Invite' })).toBeEnabled());
  view.rerender(<InviteButton {...props} identityScope="account-b/session-b" />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  expect(await screen.findByText('2222')).toBeVisible();
  expect(onRoomCreated).toHaveBeenLastCalledWith(roomB, expect.any(Function));
  expect(mockedApi.mock.calls.map(([path]) => path)).toEqual([
    '/games/game/rooms',
    '/rooms/room-a/invites?link=short',
    '/games/game/rooms',
    '/rooms/room-b/invites?link=short',
  ]);
});

it('discards a room creation that finishes after the account changes', async () => {
  let finish!: (room: unknown) => void;
  mockedApi.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const onRoomCreated = vi.fn();
  const pendingRoom: { current: PendingRoomInvite | undefined } = { current: undefined };
  const props = { branchId: 'main', buildId: 'build', gameId: 'game', onRoomCreated, pendingRoom };
  const view = render(<InviteButton {...props} identityScope="account-a/session-a" />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  view.rerender(<InviteButton {...props} identityScope="account-b/session-b" />);
  await act(async () => finish({ roomId: 'room-a', grant: 'grant-a', pin: {}, roomsUrl: 'wss://rooms.test' }));
  expect(mockedApi).toHaveBeenCalledTimes(1);
  expect(onRoomCreated).not.toHaveBeenCalled();
  expect(pendingRoom.current).toBeUndefined();
});

it('requires a verified identity to create an invitation', () => {
  render(<InviteButton branchId="main" buildId="build" gameId="game" />);
  expect(screen.getByRole('button', { name: 'Invite' })).toBeDisabled();
});

it('discards an invite that finishes after the account changes', async () => {
  let finish!: (invite: unknown) => void;
  mockedApi
    .mockResolvedValueOnce({ roomId: 'room-a', grant: 'grant-a', pin: {}, roomsUrl: 'wss://rooms.test' })
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const onRoomCreated = vi.fn();
  const pendingRoom: { current: PendingRoomInvite | undefined } = { current: undefined };
  const props = { branchId: 'main', buildId: 'build', gameId: 'game', onRoomCreated, pendingRoom };
  const view = render(<InviteButton {...props} identityScope="account-a/session-a" />);
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(mockedApi).toHaveBeenCalledTimes(2));
  view.rerender(<InviteButton {...props} identityScope="account-b/session-b" />);
  await act(async () => finish({ url: 'https://maker.test/join/a', code: '1111' }));
  expect(onRoomCreated).not.toHaveBeenCalled();
  expect(screen.queryByText('1111')).not.toBeInTheDocument();
  expect(pendingRoom.current).toBeUndefined();
});
