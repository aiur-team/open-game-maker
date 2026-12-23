import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../lib/api/client';
import { WelcomeScreen } from '../welcome/route';
import { JoinScreen } from './route';

const session = vi.hoisted(() => ({ data: { user: { id: 'u-player' } }, isPending: false }));
vi.mock('../../lib/api/session', () => ({ useSession: () => session }));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api: vi.fn(),
}));

const request = vi.mocked(api);
const lost = new TypeError('Load failed');
const away = new ApiError(502, '<html>');

function Reopen() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (
    <button type="button" onClick={() => void navigate(`${pathname}${search}`)}>
      reopen
    </button>
  );
}

function open(address: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path="/welcome" element={<WelcomeScreen />} />
          <Route path="/join/:inviteToken" element={<JoinScreen />} />
          <Route path="/g/game-1" element={<h1>The game</h1>} />
        </Routes>
        <Reopen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const inTheGame = () => screen.queryByRole('heading', { name: 'The game' }) !== null;
const letsIn = () => request.mockResolvedValue({ kind: 'play', gameId: 'game-1' });

beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// #3912: the invite is fine, so nobody may be sent away to ask for a new one.
it.each([
  ['an emailed invite', '/welcome?invite=token', lost],
  ['an emailed invite, with the server away,', '/welcome?invite=token', away],
  ['a room link', '/join/token', lost],
  ['a room link, with the server away,', '/join/token', away],
  ['a room code', '/join/1234', lost],
])('opens %s by itself after a gap', async (_, address, failure) => {
  request.mockRejectedValue(failure);
  open(address);
  // Nothing is said about a single lost request.
  await wait(900);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await wait(200);
  expect(screen.getByRole('alert')).toHaveTextContent('Could not open your invite.');
  expect(document.body).not.toHaveTextContent('Ask for a new invite');

  letsIn();
  await wait(2_000);
  expect(inTheGame()).toBe(true);
  expect(request).toHaveBeenCalledTimes(3);
});

it('asks soon, then more slowly', async () => {
  request.mockRejectedValue(lost);
  open('/join/token');
  await wait(46_000);
  // At 0, 1, 3, 7, 15, 30 and 45 seconds.
  expect(request).toHaveBeenCalledTimes(7);
});

it.each([
  ['the person taps Try again', () => fireEvent.click(screen.getByRole('button', { name: 'Try again' }))],
  ['the connection is back', () => ['offline', 'online'].forEach((name) => window.dispatchEvent(new Event(name)))],
  ['the person is back at the page', () => window.dispatchEvent(new Event('visibilitychange'))],
])('asks at once when %s', async (_, happens) => {
  request.mockRejectedValue(lost);
  open('/join/token');
  await wait(20_000);
  letsIn();
  act(() => void happens());
  await wait(10);
  expect(inTheGame()).toBe(true);
});

it('asks again when the person opens a refused invite once more', async () => {
  request.mockRejectedValue(new ApiError(410, { error: 'invite_gone' }));
  open('/join/token');
  await wait(60_000);
  expect(screen.getByRole('status')).toHaveTextContent('Link expired or already used');
  expect(request).toHaveBeenCalledTimes(1);

  letsIn();
  fireEvent.click(screen.getByRole('button', { name: 'reopen' }));
  await wait(10);
  expect(inTheGame()).toBe(true);
});

// #3958: after ten wrong codes in a home the API takes no code for an hour, but the invite link still works.
const link = `${window.location.origin}/join/${'t'.repeat(43)}`;
const joinButton = () => screen.getByRole('button', { name: 'Join room' });
const enter = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
const locked = (details?: object) => request.mockRejectedValue(new ApiError(429, { error: 'rate_limited', details }));

it('says from when a code works again, and until then takes the invite link alone', async () => {
  vi.setSystemTime(new Date(2026, 11, 23, 9, 14, 30));
  locked({ resetsAt: new Date(2026, 11, 23, 9, 58, 1).toISOString() });
  open('/join/1234');
  await wait(60_000);
  // At 09:58 it would still be a second too early.
  expect(screen.getByRole('status')).toHaveTextContent(
    'Too many wrong codes. Use the invite link, or a code again at 09:59.',
  );
  expect(screen.getByRole('textbox', { name: 'Invite link' })).toHaveValue('');
  expect(joinButton()).toBeDisabled();
  enter('5678');
  expect(joinButton()).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(1);

  letsIn();
  enter(link);
  fireEvent.click(joinButton());
  await wait(10);
  expect(inTheGame()).toBe(true);
});

it('takes a code again once the hour is over', async () => {
  locked({ resetsAt: new Date(Date.now() + 30 * 60_000).toISOString() });
  open('/join/1234');
  await wait(29 * 60_000);
  enter('5678');
  expect(joinButton()).toBeDisabled();
  await wait(60_000);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Room code or invite link' })).toHaveValue('5678');

  letsIn();
  fireEvent.click(joinButton());
  await wait(10);
  expect(request).toHaveBeenLastCalledWith('/join/5678', expect.anything());
  expect(inTheGame()).toBe(true);
});

it('speaks of an hour when an older API names no time', async () => {
  locked();
  open('/join/1234');
  await wait(60_000);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Too many wrong codes. Use the invite link, or a code again in an hour.',
  );
  expect(joinButton()).toBeDisabled();
});

// #3963: their invite waits in the email, so a bare "Not allowed" would leave them without a next step.
it.each([
  ['a room link', '/join/token', `${window.location.origin}/join/token`],
  ['a room code', '/join/1234', '1234'],
])('sends a friend with an unopened invite from %s to their email, and joins after that', async (_, address, kept) => {
  request.mockRejectedValue(new ApiError(403, { error: 'invite_unopened' }));
  open(address);
  await wait(60_000);
  expect(screen.getByRole('status')).toHaveTextContent('Open the invite in your email first.');
  expect(screen.getByRole('textbox', { name: 'Room code or invite link' })).toHaveValue(kept);
  expect(request).toHaveBeenCalledTimes(1);

  letsIn();
  fireEvent.click(joinButton());
  await wait(10);
  expect(request).toHaveBeenLastCalledWith(address, expect.anything());
  expect(inTheGame()).toBe(true);
});

it('asks again when the person opens an invite once more that never got an answer', async () => {
  request.mockReturnValue(new Promise(() => undefined));
  open('/join/token');
  await wait(10);
  letsIn();
  fireEvent.click(screen.getByRole('button', { name: 'reopen' }));
  await wait(10);
  expect(inTheGame()).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});
