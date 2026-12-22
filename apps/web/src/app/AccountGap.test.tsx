import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { authClient } from '../lib/api/auth';
import { collectScreenRoutes } from './router';
import type { ScreenRoute } from './screen';

type Answer = () => Promise<Response>;
const says =
  (body: object | null, status = 200): Answer =>
  async () =>
    Response.json(body, { status });
const lost: Answer = () => Promise.reject(new TypeError('Load failed'));
const silent: Answer = () => new Promise(() => {});
const givenUp = (signal?: AbortSignal | null) =>
  new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
const signedIn = says({ user: { id: 'kim' }, session: { id: 'session of kim' } });
const nobody = says(null);

/** What the server answers about the session and the account, and when the app asked for the session. */
let session: Answer;
let me: Answer;
let asked: number[];
let start: number;
beforeEach(() => {
  // The sign-in library remembers the last answer beyond a test. Every visit here starts without one.
  const store = authClient.$store.atoms.session as unknown as { value: object; set(state: object): void };
  store.set({ ...store.value, data: null, error: null, isPending: true });
  authClient.$store.notify('$sessionSignal');
  vi.useFakeTimers();
  session = signedIn;
  me = says({ capability: 'creator', name: 'Kim', nameSetupRequired: false });
  asked = [];
  start = Date.now();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      if (String(input).endsWith('/me')) return me();
      asked.push(Math.round((Date.now() - start) / 100) / 10);
      return Promise.race([session(), givenUp(init?.signal)]);
    }),
  );
});
afterEach(async () => {
  cleanup();
  focusManager.setFocused(undefined);
  // The sign-in library lets go of the session a second after its last reader; the shared setup waits for that.
  await vi.advanceTimersByTimeAsync(2_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const stub = (path: string, name: string, auth: ScreenRoute['auth']) => ({
  route: { path, element: <h1>{name}</h1>, chrome: 'bare', auth } satisfies ScreenRoute,
});
async function open(address: string) {
  const router = createMemoryRouter(
    collectScreenRoutes({
      all: stub('/all', 'Your games', 'required'),
      join: stub('/join/:inviteToken?', 'Invite', 'required'),
      welcome: stub('/welcome', 'Emailed invite', 'required'),
      game: stub('/g/:gameId', 'Game', 'required'),
      play: stub('/play/:ref', 'Game link', 'none'),
      title: stub('/', 'Title', 'none'),
      signin: stub('/signin', 'Sign in', 'none'),
    }),
    { initialEntries: [address] },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: 1 } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await wait(10);
  return () => `${router.state.location.pathname}${router.state.location.search}`;
}
const heading = () => screen.queryByRole('heading')?.textContent;
const message = () => screen.queryByRole('alert')?.textContent;

it.each([
  ['/all', 'Your games'],
  ['/join/invite-1?test', 'Invite'],
  ['/g/game-1?mode=play', 'Game'],
  ['/play/castle', 'Game link'],
  ['/signin?next=%2Fjoin%2Finvite-1&magic=1', 'Sign in'],
])('waits at %s while the server is away, and opens it by itself', async (address, name) => {
  session = lost;
  const at = await open(address);
  await wait(5_000);
  expect(message()).toBe('Could not load your account.Try again');
  expect(heading()).toBeUndefined();
  expect(at()).toBe(address);

  session = signedIn;
  await wait(5_000);
  expect(message()).toBeUndefined();
  expect(heading()).toBe(name);
  expect(at()).toBe(address);
});

it.each([
  ['nobody answers', lost],
  ['the question stays open', silent],
])('tells a new friend with an invite when %s, and then lets them sign in', async (_, away) => {
  session = away;
  const at = await open('/welcome?invite=invite-1');
  await wait(5_100);
  expect(message()).toBe('Could not load your account.Try again');
  expect(at()).toBe('/welcome?invite=invite-1');

  session = nobody;
  await wait(5_000);
  expect(message()).toBeUndefined();
  expect(heading()).toBe('Sign in');
  expect(at()).toBe('/signin?next=%2Fwelcome%3Finvite%3Dinvite-1');
});

it('says nothing yet about an answer that takes a few seconds, and still takes one that comes later', async () => {
  let answer: (response: Response) => void = () => {};
  session = () => new Promise((resolve) => (answer = resolve));
  await open('/all');
  await wait(4_900);
  expect(message()).toBeUndefined();
  await wait(200);
  expect(message()).toBe('Could not load your account.Try again');
  answer(await signedIn());
  await wait(50);
  expect(message()).toBeUndefined();
  expect(heading()).toBe('Your games');
  expect(asked).toEqual([0]);
});

it('says that there is no connection, and opens the screen by itself once there is one', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  session = lost;
  const at = await open('/all');
  await wait(1_100);
  expect(message()).toBe('No internet connection.Try again');

  // There is a connection, but the server is still away.
  onLine.mockReturnValue(true);
  act(() => void window.dispatchEvent(new Event('online')));
  expect(message()).toBe('No internet connection.Try again');
  await wait(1_100);
  expect(message()).toBe('Could not load your account.Try again');

  session = signedIn;
  act(() => void window.dispatchEvent(new Event('online')));
  await wait(50);
  expect(heading()).toBe('Your games');
  expect(at()).toBe('/all');
});

it('says nothing about a single lost request', async () => {
  session = () => (asked.length === 1 ? lost : signedIn)();
  await open('/all');
  await wait(900);
  expect(message()).toBeUndefined();
  await wait(200);
  expect(heading()).toBe('Your games');
  expect(asked).toEqual([0, 1]);
});

it.each([
  ['an empty session', nobody],
  ['a 401', says({ code: 'UNAUTHORIZED' }, 401)],
])('shows the sign-in page at once for %s', async (_, answer) => {
  session = answer;
  const at = await open('/g/game-1?mode=play');
  expect(heading()).toBe('Sign in');
  expect(at()).toBe('/signin?next=%2Fg%2Fgame-1%3Fmode%3Dplay');
  expect(asked).toEqual([0]);
});

it.each([403, 429, 500, 502, 503])('does not take a %i for a sign-out', async (status) => {
  session = says({ error: 'no answer' }, status);
  const at = await open('/all');
  await wait(1_100);
  expect(message()).toContain('Could not load your account.');
  expect(at()).toBe('/all');
});

it('asks soon, then more slowly', async () => {
  session = lost;
  await open('/all');
  await wait(53_000);
  // Each question is asked a second time after a second.
  expect(asked).toEqual([0, 1, 2, 3, 5, 6, 10, 11, 19, 20, 35, 36, 51, 52]);
});

it('goes on asking when every question stays open', async () => {
  session = silent;
  await open('/all');
  for (let second = 0; second < 50; second++) await wait(1_000);
  // The second one comes a second after the message. From then on each gets 15 seconds before the next one.
  expect(asked).toEqual([0, 6, 23, 42]);
  expect(message()).toBe('Could not load your account.Try again');
});

it.each([
  ['the connection is back', () => window.dispatchEvent(new Event('online'))],
  ['the person is back in the tab', () => document.dispatchEvent(new Event('visibilitychange'))],
  ['the person asks', () => fireEvent.click(screen.getByRole('button', { name: 'Try again' }))],
])('asks at once when %s', async (_, happens) => {
  session = lost;
  await open('/all');
  await wait(25_000);
  expect(heading()).toBeUndefined();
  session = signedIn;
  act(() => void happens());
  await wait(50);
  expect(heading()).toBe('Your games');
});

it('shows the sign-in page at once when another tab signs out', async () => {
  const at = await open('/all');
  expect(heading()).toBe('Your games');
  session = nobody;
  const newValue = JSON.stringify({ event: 'session', data: { trigger: 'signout' } });
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'better-auth.message', newValue })));
  await wait(50);
  expect(heading()).toBe('Sign in');
  expect(at()).toBe('/signin?next=%2Fall');
});

it.each([
  ['an open screen', 'gets no answer', signedIn, '/all', 'Your games', lost],
  ['an open screen', 'stays open', signedIn, '/all', 'Your games', silent],
  ['the sign-in form', 'gets no answer', nobody, '/signin', 'Sign in', lost],
  ['the sign-in form', 'stays open', nobody, '/signin', 'Sign in', silent],
])('leaves %s alone when a later question %s', async (_, __, first, address, name, away) => {
  session = first;
  await open(address);
  session = away;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await wait(20_000);
  expect(asked.length).toBeGreaterThan(1);
  expect(message()).toBeUndefined();
  expect(heading()).toBe(name);
});

it('asks for the account again by itself, too', async () => {
  me = lost;
  await open('/all');
  await wait(1_100);
  expect(message()).toBe('Could not load your account.Try again');
  me = says({ capability: 'creator', name: 'Kim', nameSetupRequired: false });
  await wait(1_100);
  expect(message()).toBeUndefined();
  expect(heading()).toBe('Your games');
});

it('shows the title page without an answer', async () => {
  session = lost;
  await open('/');
  await wait(1_100);
  expect(heading()).toBe('Title');
});

it('shows the title page after a few seconds when the server stays silent, and keeps it from then on', async () => {
  session = silent;
  await open('/');
  await wait(4_900);
  expect(heading()).toBeUndefined();
  await wait(200);
  const title = screen.getByRole('heading', { name: 'Title' });
  // Somebody is signed in after all, and the server takes its time again.
  me = silent;
  session = signedIn;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await wait(20_000);
  expect(screen.getByRole('heading')).toBe(title);
});

it.each([
  ['stays open', silent],
  ['gets no answer', lost],
])('keeps the title page when a visitor comes back to it and the question %s', async (_, away) => {
  session = nobody;
  await open('/');
  const title = screen.getByRole('heading', { name: 'Title' });
  await wait(10_000);
  session = away;
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  for (let step = 0; step < 100; step++) {
    await wait(50);
    expect(screen.queryByRole('heading')).toBe(title);
  }
  expect(asked.length).toBeGreaterThan(1);
});

it('still asks for a missing name on the title page', async () => {
  me = says({ capability: 'creator', name: '', nameSetupRequired: true });
  await open('/');
  await wait(50);
  expect(heading()).toBe('Your name');
});
