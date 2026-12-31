import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** What the page does before any script of the app: public/theme-init.js. */
function openPage(path: string) {
  window.history.replaceState(null, '', path);
  new Function(readFileSync(join(process.cwd(), 'public/theme-init.js'), 'utf8'))();
}

let answers: Record<string, () => Response>;
const asked: string[] = [];

beforeEach(() => {
  asked.length = 0;
  answers = {
    '/auth/get-session': () => json({ user: { id: 'kim' } }),
    '/api/v1/me': () => json({ capability: 'player' }),
    '/api/v1/games': () => json({ games: [{ id: 'g1' }] }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL) => {
      const path = new URL(String(input), window.location.origin).pathname;
      asked.push(path);
      return Promise.resolve(answers[path]!());
    }),
  );
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (window as { ogmHeadStart?: unknown }).ogmHeadStart;
});

const app = async () => ({ ...(await import('./client')), ...(await import('./auth')) });

it('answers the first questions of the games list from the head start, without a second request', async () => {
  openPage('/all');
  const { api, authFetch } = await app();
  expect(await (await authFetch('/auth/get-session')).json()).toEqual({ user: { id: 'kim' } });
  expect(await Promise.all([api('/me'), api('/me'), api('/games')])).toEqual([
    { capability: 'player' },
    { capability: 'player' },
    { games: [{ id: 'g1' }] },
  ]);
  expect(asked).toEqual(['/auth/get-session', '/api/v1/me', '/api/v1/games']);
  await api('/me');
  expect(asked).toHaveLength(4);
});

it('asks only who is signed in when nobody is', async () => {
  answers['/auth/get-session'] = () => json(null);
  openPage('/all');
  await new Promise((resolve) => setTimeout(resolve));
  expect(asked).toEqual(['/auth/get-session']);
});

it.each(['/', '/all/catalogue', '/g/game', '/signin'])('asks nothing ahead on %s', (path) => {
  openPage(path);
  expect(asked).toEqual([]);
});

it('asks nothing ahead when the API is at another address', () => {
  document.documentElement.dataset.ogmApiElsewhere = '';
  openPage('/all');
  delete document.documentElement.dataset.ogmApiElsewhere;
  expect(asked).toEqual([]);
});

it("does not read the server's time from an early answer", async () => {
  const sent = { headers: { date: 'Thu, 31 Dec 2026 05:00:00 GMT' } };
  answers['/api/v1/me'] = () => new Response('{}', sent);
  openPage('/all');
  const { api } = await app();
  const { serverNow } = await import('./server-clock');
  await api('/me');
  expect(serverNow()).toBeUndefined();
  await api('/me');
  await api('/me');
  expect(serverNow()).toBeDefined();
});

it('asks again when an early question failed', async () => {
  let first = true;
  answers['/api/v1/me'] = () => {
    const failed = first;
    first = false;
    return failed ? json({ error: 'busy' }, 503) : json({ capability: 'creator' });
  };
  openPage('/all');
  const { api } = await app();
  expect(await api('/me')).toEqual({ capability: 'creator' });
});

it('gives no early answer to a page that has been open for a while', async () => {
  openPage('/all');
  const { api } = await app();
  const now = performance.now();
  vi.spyOn(performance, 'now').mockReturnValue(now + 6_000);
  await api('/me');
  expect(asked.filter((path) => path === '/api/v1/me')).toHaveLength(2);
});

it('gives no early answer after a change, or once the page was left', async () => {
  answers['/api/v1/games/g1'] = () => json({});
  openPage('/all');
  const { api } = await app();
  await api('/games');
  await api('/games/g1', { method: 'PATCH', json: { title: 'Forest' } });
  await api('/games');
  expect(asked.filter((path) => path === '/api/v1/games')).toHaveLength(2);

  vi.resetModules();
  const again = await app();
  window.dispatchEvent(new Event('pagehide'));
  await again.api('/me');
  expect(asked.filter((path) => path === '/api/v1/me')).toHaveLength(2);
});

it('gives no early answer after signing out', async () => {
  answers['/auth/sign-out'] = () => json({});
  openPage('/all');
  const { api, authFetch } = await app();
  await authFetch('/auth/sign-out', { method: 'POST' });
  await api('/me');
  expect(asked.filter((path) => path === '/api/v1/me')).toHaveLength(2);
});

it('ends the wait for an early answer with the signal of the caller', async () => {
  openPage('/all');
  (window as { ogmHeadStart?: Record<string, Promise<Response>> }).ogmHeadStart!['/api/v1/games'] = new Promise(
    () => {},
  );
  const { api } = await app();
  const stop = new AbortController();
  const answer = api('/games', { signal: stop.signal });
  stop.abort(new Error('left'));
  await expect(answer).rejects.toThrow('left');
});
