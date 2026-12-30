import { schema } from '@ogm/db';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { cookiePair, SESSION_COOKIE, signIn } from './auth-helpers.js';
import { makeApp } from './helpers.js';

const DAY = 24 * 60 * 60;
const START = Date.parse('2026-12-01T00:00:00.000Z');
const day = (days: number) => vi.setSystemTime(START + days * DAY * 1000);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  day(0);
});
afterEach(() => vi.useRealTimers());

/** A browser: it keeps the session cookie until its Max-Age and sends nothing after that. */
async function browser() {
  const { app, deps } = await makeApp();
  const outbox = () =>
    deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const { session, token } = await signIn(app, outbox, 'kim@example.com');
  let jar = { pair: session, until: START + 7 * DAY * 1000 };
  const ask = async (path: string, init: RequestInit = {}) => {
    const cookie = Date.now() < jar.until ? jar.pair : '';
    const response = await app.request(path, { ...init, headers: { cookie, ...init.headers } });
    const sent = response.headers.getSetCookie().find((line) => line.startsWith(`${SESSION_COOKIE}=`));
    if (sent) jar = { pair: cookiePair(response, SESSION_COOKIE)!, until: Date.now() + age(sent) * 1000 };
    return { response, sent };
  };
  const signedIn = async () => (await ask('/api/v1/me')).response.status === 200;
  const start = async () => (await ask('/auth/get-session')).sent;
  const expires = () => deps.db.select().from(schema.session).get()!.expiresAt.getTime();
  return { app, deps, session, token, ask, signedIn, start, expires };
}
const age = (cookie: string) => Number(/Max-Age=(\d+)/iu.exec(cookie)![1]);
const flags = (cookie: string) =>
  cookie
    .split('; ')
    .slice(1)
    .filter((part) => !/^Max-Age=/iu.test(part))
    .sort();

it('keeps a browser signed in that is used, past the seven days of its first cookie', async () => {
  const { signedIn, start } = await browser();
  day(2);
  expect(await signedIn()).toBe(true);
  day(3);
  expect(age((await start())!)).toBe(7 * DAY);
  day(8);
  expect(await signedIn()).toBe(true);
  // Nobody opened the app again, so the renewed cookie and the session end together.
  day(10.1);
  expect(await signedIn()).toBe(false);
});

it('gives a cookie that ends before its session the rest of the session, with the same flags', async () => {
  const { deps, signedIn, start } = await browser();
  // As any request left it until #4833: on day 6 the session was renewed, and the browser's cookie was not.
  deps.db
    .update(schema.session)
    .set({ expiresAt: new Date(START + 13 * DAY * 1000) })
    .run();
  day(6.5);
  const healed = (await start())!;
  expect(age(healed)).toBe(6.5 * DAY);
  day(12);
  expect(await signedIn()).toBe(true);
  const renewed = (await start())!;
  expect(age(renewed)).toBe(7 * DAY);
  expect(flags(healed)).toEqual(flags(renewed));
  expect(flags(healed)).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'Path=/']));
  expect(healed.split(';')[0]).toBe(renewed.split(';')[0]);
});

it('gives no cookie for a session that was signed out, ended or ran out, or to somebody taken off the list', async () => {
  const lives = async (end: (made: Awaited<ReturnType<typeof browser>>) => unknown) => {
    day(0);
    const made = await browser();
    day(1.5);
    await end(made);
    const response = await made.app.request('/auth/get-session', { headers: { cookie: made.session } });
    return response.headers.getSetCookie().some((line) => line.startsWith(`${SESSION_COOKIE}=`) && age(line) > 0);
  };
  const origin = { origin: 'https://makeopen.games' };
  expect(await lives(() => day(0.5))).toBe(true);
  expect(await lives(({ ask }) => ask('/auth/sign-out', { method: 'POST', headers: origin }))).toBe(false);
  expect(await lives(({ deps }) => deps.sqlite.prepare('DELETE FROM session').run())).toBe(false);
  expect(await lives(() => day(7.1))).toBe(false);
  expect(
    await lives(({ deps }) => {
      day(0.5);
      deps.sqlite.prepare("DELETE FROM allowed_users WHERE email = 'kim@example.com'").run();
    }),
  ).toBe(false);
});

it('still renews a device that signs in with a token by any request, and sends it no cookie', async () => {
  const { app, token, expires } = await browser();
  const headers = { authorization: `Bearer ${token}` };
  day(2);
  expect((await app.request('/api/v1/me', { headers })).status).toBe(200);
  expect(expires()).toBe(START + 9 * DAY * 1000);
  expect((await app.request('/auth/get-session', { headers })).headers.getSetCookie()).toEqual([]);
});
