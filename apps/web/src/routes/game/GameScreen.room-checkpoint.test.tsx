import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { readyPlayFrame, renderGame, roomOverride } from './GameScreen.test.fixture';

const checkpoint = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock('./leave-save', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./leave-save')>()),
  useFinalNativeCheckpoint: () => ({ checkpoint, checkpointing: false, inProgress: { current: false } }),
}));

beforeEach(() => {
  checkpoint.mockReset();
  roomOverride.enabled = true;
});

function mockRoomRequests() {
  const created = {
    roomId: 'room-1',
    grant: 'memory-only',
    pin: { gameId: 'game', branchId: 'main', buildId: 'build' },
    roomsUrl: 'wss://rooms.test',
  };
  const fetch = vi.fn(async (url: string) =>
    Response.json(url.includes('/invites') ? { url: 'https://maker.test/join/one', code: '0123' } : created),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

it('waits for the final checkpoint before entering a newly created room', async () => {
  let finish!: (saved: boolean) => void;
  checkpoint.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
  mockRoomRequests();
  renderGame('/g/game?mode=play');
  await readyPlayFrame();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
  await act(async () => {});
  expect(screen.getByTestId('location-search')).not.toHaveTextContent('room=room-1');
  await act(async () => finish(true));
  await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('room=room-1'));
});

it('keeps the created room after a failed checkpoint so the same room can be retried', async () => {
  checkpoint.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const fetch = mockRoomRequests();
  renderGame('/g/game?mode=play');
  await readyPlayFrame();
  fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.getByRole('button', { name: 'Invite' })).toBeEnabled());
  expect(screen.getByTestId('location-search')).not.toHaveTextContent('room=room-1');
  fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
  await waitFor(() => expect(screen.getByTestId('location-search')).toHaveTextContent('room=room-1'));
  expect(checkpoint).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.filter(([url]) => url === '/api/v1/games/game/rooms')).toHaveLength(1);
  expect(fetch.mock.calls.filter(([url]) => url === '/api/v1/rooms/room-1/invites?link=short')).toHaveLength(1);
});
