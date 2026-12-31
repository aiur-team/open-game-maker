import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '../../lib/api/client';
import { clearRoomGrant } from './grant-store';
import { JoinScreen } from './route';

const session = vi.hoisted(() => ({ data: { user: { id: 'u-player' } } as object | null }));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ ...session, isPending: false }) }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));
const mockedApi = vi.mocked(api);
const grant = `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 })).replaceAll('=', '')}.signature`;

function Location() {
  const { pathname, search } = useLocation();
  return <output>{`${pathname}${search}`}</output>;
}

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/join/:inviteToken?" element={<JoinScreen />} />
          <Route path="/:slug/join/:inviteToken" element={<JoinScreen />} />
          <Route path="*" element={<Location />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function submit(value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Room code or invite link' }), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
}

beforeEach(() => {
  session.data = { user: { id: 'u-player' } };
  mockedApi.mockReset().mockResolvedValue({
    roomId: 'room-1',
    grant,
    pin: { gameId: 'game-1', branchId: 'branch-1', buildId: 'build-1' },
    roomsUrl: 'wss://rooms.test',
  });
  act(() => clearRoomGrant());
});
afterEach(cleanup);

const room = '/g/game-1?v=branch-1&room=room-1&mode=play';

it("opens a room's own link", async () => {
  open('/castle-game/join/12bc34');
  await screen.findByText(room);
  expect(mockedApi).toHaveBeenCalledWith('/join/12bc34', expect.anything());
});

it.each([
  ['12BC34', '12bc34'],
  [' 12b-c3o ', '12bc30'],
  [`${window.location.origin}/castle-game/join/12bc34`, '12bc34'],
])('takes a submitted %s to the same room', async (value, code) => {
  open('/join');
  submit(value);
  await screen.findByText(room);
  expect(mockedApi).toHaveBeenCalledWith(`/join/${code}`, expect.anything());
});

it('says what it takes when the text is neither a code nor a link', async () => {
  open('/join');
  submit('12ab');
  expect(await screen.findByRole('status')).toHaveTextContent('Enter a room code or invite link');
  expect(mockedApi).not.toHaveBeenCalled();
});

it('sends somebody without an account to sign in, and back to the room', async () => {
  session.data = null;
  open('/castle-game/join/12bc34');
  await screen.findByText('/signin?next=%2Fcastle-game%2Fjoin%2F12bc34');
  expect(mockedApi).not.toHaveBeenCalled();
});
