import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { signIn } from './auth-helpers.js';
import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const person = (userId: string): TestUser => ({
  kind: 'user',
  userId,
  displayName: userId,
  platformRole: 'none',
  capability: 'creator',
  email: `${userId}@example.com`,
});

async function makers() {
  const deps = makeDeps();
  const now = new Date();
  for (const { userId, email } of [person('kim'), person('sam')])
    deps.db
      .insert(schema.user)
      .values({ id: userId, name: userId, email, emailVerified: true, createdAt: now, updatedAt: now })
      .run();
  installUsers(deps, [person('kim'), person('sam')]);
  const { app } = await makeApp(deps);
  return async (userId: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await app.request('/api/v1/new-game/unfinished', {
      method,
      headers: { ...asUser(userId), 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
  };
}

const none = { status: 200, body: { unfinished: null } };
const moved = { status: 409, body: { error: 'unfinished_game_moved' } };
const picks = { step: 'world', choices: { genre: { picks: ['adventure'] } } };

afterEach(() => void vi.useRealTimers());

it('gives a maker their one unfinished game on any device, and another maker nothing', async () => {
  const ask = await makers();
  expect(await ask('kim', 'GET')).toEqual(none);
  expect((await ask('kim', 'PUT', { version: 'a', picks })).status).toBe(204);
  expect(await ask('kim', 'GET')).toMatchObject({ body: { unfinished: { version: 'a', picks } } });
  expect(await ask('sam', 'GET')).toEqual(none);
  await ask('sam', 'DELETE');
  expect((await ask('kim', 'PUT', { base: 'a', version: 'b', picks: { step: 'talk' } })).status).toBe(204);
  expect(await ask('kim', 'GET')).toMatchObject({ body: { unfinished: { version: 'b', picks: { step: 'talk' } } } });
});

it('refuses a device that did not see the latest copy, and never brings an ended game back', async () => {
  const ask = await makers();
  await ask('kim', 'PUT', { version: 'a', picks });
  expect((await ask('kim', 'PUT', { version: 'a', picks })).status).toBe(204);
  await ask('kim', 'PUT', { base: 'a', version: 'b', picks });
  // Sent twice, because the first answer was lost.
  expect((await ask('kim', 'PUT', { base: 'a', version: 'b', picks })).status).toBe(204);
  expect(await ask('kim', 'PUT', { base: 'a', version: 'c', picks: {} })).toEqual(moved);
  expect(await ask('kim', 'PUT', { version: 'c', picks: {} })).toEqual(moved);
  expect(await ask('kim', 'GET')).toMatchObject({ body: { unfinished: { version: 'b', picks } } });
  expect((await ask('kim', 'DELETE')).status).toBe(204);
  expect(await ask('kim', 'PUT', { base: 'b', version: 'd', picks })).toEqual(moved);
  expect(await ask('kim', 'GET')).toEqual(none);
});

it('does not save one account’s picks for the account that signed in since', async () => {
  const ask = await makers();
  const from = { 'x-ogm-expected-user-id': 'kim' };
  expect(await ask('sam', 'PUT', { version: 'a', picks }, from)).toMatchObject({ status: 409 });
  expect(await ask('sam', 'GET')).toEqual(none);
});

it('forgets it after a week', async () => {
  const ask = await makers();
  await ask('kim', 'PUT', { version: 'a', picks });
  vi.useFakeTimers({ now: Date.now() + 8 * 24 * 60 * 60 * 1000, toFake: ['Date'] });
  expect(await ask('kim', 'GET')).toEqual(none);
  expect((await ask('kim', 'PUT', { version: 'b', picks })).status).toBe(204);
});

// The app ends the game with the last sign-in by this answer (apps/web/src/lib/api/auth.ts).
it('tells a maker which of their sign-ins are live', async () => {
  const { app, deps } = await makeApp();
  const outbox = () => deps.sqlite.prepare('SELECT * FROM mail_outbox ORDER BY created_at').all() as { text: string }[];
  const phone = await signIn(app, outbox, 'kim@example.com');
  const live = async () => {
    const response = await app.request('/auth/list-sessions', { headers: { cookie: phone.session } });
    return (await response.json()) as { id: string; userId: string }[];
  };
  const [only, ...others] = await live();
  expect(only).toMatchObject({ id: expect.any(String), userId: expect.any(String) });
  expect(others).toEqual([]);
  await signIn(app, outbox, 'kim@example.com');
  expect(await live()).toHaveLength(2);
});
