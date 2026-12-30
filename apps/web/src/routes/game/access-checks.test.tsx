import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '../../lib/api/client';
import { KeptSessionContext, type KeptSession } from '../../lib/api/kept-session';
import { useAccessChecks } from './access-checks';

type Answer = () => Promise<Response>;
const says =
  (body: object | null, status = 200): Answer =>
  async () =>
    Response.json(body, { status });
const refused = (status: number) => says({ error: 'refused' }, status);
const lost: Answer = () => Promise.reject(new TypeError('Failed to fetch'));
const noAnswer: Answer = () => new Promise(() => {});
const lostAfterAMinute: Answer = () =>
  new Promise((_, reject) => setTimeout(reject, 60_000, new TypeError('Failed to fetch')));
/** The app asks once more after a failure, and by then the connection may be gone. */
const refusedThen = (status: number, next: Answer): Answer => {
  let asked = 0;
  return () => (asked++ ? next : refused(status))();
};
const account = (id: string, capability = 'creator') => ({ user: { id }, capability, platformRole: 'none' });
/** What any other answer says about an owner who has become a player. */
const player = { 'x-ogm-user-id': 'owner', 'x-ogm-capability': 'player', 'x-ogm-platform-role': 'none' };

/** Who this browser is signed in as, and what the API answers about the account and the game. */
let signedIn: string | null;
let me: Answer;
let game: Answer;
const allIsWell = () => {
  signedIn = 'owner';
  me = () => (signedIn ? says(account(signedIn)) : refused(401))();
  game = says({ id: 'game', title: 'Goblin Cellar', canEdit: true });
};
beforeEach(() => {
  vi.useFakeTimers();
  allIsWell();
  const answer = async (input: unknown) => {
    const url = String(input);
    if (url.includes('/auth/get-session'))
      return Response.json(signedIn && { user: { id: signedIn }, session: { id: `session of ${signedIn}` } });
    if (url.endsWith('/me')) return me();
    return /\/games\/(?:game|other)$/u.test(url) ? game() : Response.json({}, { headers: player });
  };
  vi.stubGlobal('fetch', vi.fn(answer));
});
afterEach(async () => {
  cleanup();
  focusManager.setFocused(undefined);
  // The sign-in library lets go of the session a second after its last reader; the shared setup waits for that.
  await vi.advanceTimersByTimeAsync(2_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Time for a check, its second try and the ten seconds each may take. */
const wait = (ms = 52_000) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Somebody comes back to the tab, which asks for everything again. */
const comeBack = async () => {
  act(() => focusManager.setFocused(false));
  await wait(12_000);
  act(() => focusManager.setFocused(true));
  await wait(25_000);
};
/** Another tab signs out, or in as somebody else. The sign-in library tells this tab through the browser's storage. */
const inAnotherTab = (user: string | null) => {
  signedIn = user;
  const newValue = JSON.stringify({ event: 'session', data: { trigger: 'signout' } });
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'better-auth.message', newValue })));
};

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000 } } });
async function openGame(client = newClient(), kept?: KeptSession) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <KeptSessionContext value={kept}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </KeptSessionContext>
  );
  const awaitingEditor = { current: false };
  const { result, rerender } = renderHook((id: string) => useAccessChecks(id, awaitingEditor), {
    initialProps: 'game',
    wrapper,
  });
  await wait(25_000);
  return {
    failed: () => Object.entries(result.current).flatMap(([name, check]) => (check.isError ? [name] : [])),
    /** What the game screen asks for before it shows the editor. */
    mayEdit: () => {
      const { account, me, game } = result.current;
      const creator = account.data?.capability === 'creator' && me.data?.capability === 'creator';
      return creator && me.attested && !me.isError && !game.isError && game.data?.canEdit === true;
    },
    goTo: rerender,
  };
}

it.each([
  ['the connection is lost', lost],
  ['the server fails', refused(500)],
  ['nothing answers', noAnswer],
])('keeps what the last checks said while %s', async (_what, failure) => {
  const client = newClient();
  const { failed, mayEdit } = await openGame(client);
  me = game = failure;
  // A menu that opens asks for the account too.
  void client.invalidateQueries({ queryKey: ['account-capability'] });
  await wait();
  await comeBack();
  expect(failed()).toEqual([]);
  expect(mayEdit()).toBe(true);
});

it.each([
  ['the account is refused (401)', () => void (me = refused(401))],
  ['the account is refused (403)', () => void (me = refused(403))],
  ['the account is refused (404)', () => void (me = refused(404))],
  ['the game is refused (403)', () => void (game = refused(403))],
  ['the game is refused (404)', () => void (game = refused(404))],
  ['the account is refused as the connection goes', () => void (me = refusedThen(404, lost))],
  ['the game is refused as the connection goes', () => void (game = refusedThen(403, lost))],
  [
    'the game is refused and then nothing answers',
    () => ((game = refusedThen(403, lostAfterAMinute)), void (me = lost)),
  ],
  ['the account becomes a player', () => void (me = says(account('owner', 'player')))],
  ['another answer names a lower role', () => ((me = noAnswer), act(() => api<void>('/jobs')))],
  ['somebody signs out in another tab', () => inAnotherTab(null)],
  ['another account signs in in another tab', () => ((me = game = noAnswer), inAnotherTab('somebody else'))],
  ['the answer is about another account', () => void (me = says(account('somebody else')))],
])('closes the editor when %s, and a lost connection after it brings nothing back', async (_what, change) => {
  const { mayEdit } = await openGame();
  expect(mayEdit()).toBe(true);
  await change();
  await comeBack();
  expect(mayEdit()).toBe(false);
  me = game = lost;
  await wait();
  await comeBack();
  expect(mayEdit()).toBe(false);

  allIsWell();
  inAnotherTab('owner');
  await comeBack();
  expect(mayEdit()).toBe(true);
});

it('keeps a running game as it is when the sign-in ends, and still hears a refusal', async () => {
  const session = { user: { id: 'owner' }, session: { id: 'first' } } as KeptSession['session'];
  const { failed, mayEdit } = await openGame(newClient(), { session, ended: false, playing: true });
  me = game = refused(401);
  await comeBack();
  expect(failed()).toEqual([]);
  expect(mayEdit()).toBe(true);
  me = refused(403);
  await comeBack();
  expect(mayEdit()).toBe(false);
});

it('asks for the game again after a gap, so a refusal is not missed', async () => {
  const { mayEdit } = await openGame();
  game = lost;
  await comeBack();
  expect(mayEdit()).toBe(true);
  game = refused(403);
  await wait(35_000);
  expect(mayEdit()).toBe(false);
});

it('does not let the answer about one game stand for the next', async () => {
  const client = newClient();
  const { failed, goTo, mayEdit } = await openGame(client);
  // An earlier visit left an old answer and a failed check behind.
  const other = { queryKey: ['game', 'other', 'owner', 'session of owner'], queryFn: lost, retry: false };
  client.setQueryData(other.queryKey, { id: 'other', canEdit: true });
  await act(() => client.fetchQuery({ ...other, staleTime: 0 }).catch(() => undefined));
  game = lost;
  goTo('other');
  expect(mayEdit()).toBe(false);
  await wait(5_000);
  expect(failed()).toEqual(['game']);
  expect(mayEdit()).toBe(false);
});

it.each([
  ['the connection is lost', lost],
  ['the server fails', refused(500)],
  ['nothing answers', noAnswer],
])('opens nothing on a first visit while %s', async (_what, failure) => {
  me = game = failure;
  const { failed, mayEdit } = await openGame();
  expect(failed()).toContain('me');
  expect(mayEdit()).toBe(false);
});
