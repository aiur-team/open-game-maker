import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useSignInEnded } from '../lib/api/kept-session';
import { useSession } from '../lib/api/session';
import { collectScreenRoutes } from './router';

type Answer = { user: { id: string }; session: { id: string } } | null;
const live = vi.hoisted(() => ({
  state: { data: null as unknown, isPending: false, error: null },
  listeners: new Set<() => void>(),
}));
vi.mock('../lib/api/auth', async (original) => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    live.listeners.add(listener);
    return () => live.listeners.delete(listener);
  };
  return { ...(await original<object>()), useSession: () => useSyncExternalStore(subscribe, () => live.state) };
});
vi.mock('../lib/api/capability', () => ({
  useCapability: () => ({ data: {}, isError: false, isPending: false, refetch: vi.fn() }),
}));

const player = (id: string, session: string): Answer => ({ user: { id }, session: { id: session } });
const answer = (data: Answer) =>
  act(() => {
    live.state = { data, isPending: false, error: null };
    live.listeners.forEach((listener) => listener());
  });

let games = 0;
function Game() {
  const { data } = useSession();
  const [game] = useState(() => ++games);
  return <p>{`game ${game} ${data?.user.id} ${data?.session.id}${useSignInEnded() ? ' ended' : ''}`}</p>;
}

function open(address: string) {
  const bare = { chrome: 'bare', auth: 'required' } as const;
  const routes = collectScreenRoutes({
    '../routes/game/route.tsx': { route: { ...bare, path: '/g/:gameId', element: <Game /> } },
    '../routes/all/route.tsx': { route: { ...bare, path: '/all', element: <p>Games</p> } },
    '../routes/signin/route.tsx': { route: { ...bare, auth: 'none', path: '/signin', element: <p>Sign-in page</p> } },
  });
  const router = createMemoryRouter(routes, { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  games = 0;
  live.state = { data: player('u1', 's1'), isPending: false, error: null };
});
afterEach(cleanup);

it('keeps the running game when the sign-in ends, and after the same player signs in again', () => {
  open('/g/g1?mode=play');
  expect(screen.getByText('game 1 u1 s1')).toBeVisible();
  answer(null);
  expect(screen.getByText('game 1 u1 s1 ended')).toBeVisible();
  answer(player('u1', 's2'));
  expect(screen.getByText('game 1 u1 s1')).toBeVisible();
});

it('hands the screen to another player who signs in', () => {
  open('/g/g1?mode=play');
  answer(null);
  answer(player('u2', 's2'));
  expect(screen.getByText('game 1 u2 s2')).toBeVisible();
});

it('asks for a sign-in after signing out in another tab, in the editor and on other screens', async () => {
  open('/g/g1?mode=play');
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: 'better-auth.message',
      newValue: JSON.stringify({ event: 'session', data: { trigger: 'signout' } }),
    }),
  );
  answer(null);
  expect(await screen.findByText('Sign-in page')).toBeVisible();
  cleanup();

  for (const address of ['/g/g1?mode=edit', '/all']) {
    live.state = { data: player('u1', 's1'), isPending: false, error: null };
    open(address);
    answer(null);
    expect(await screen.findByText('Sign-in page')).toBeVisible();
    cleanup();
  }
});

it('asks for a sign-in when the player leaves the game while signed out', async () => {
  const router = open('/g/g1?mode=play');
  answer(null);
  await act(() => router.navigate('/all'));
  expect(await screen.findByText('Sign-in page')).toBeVisible();
});
