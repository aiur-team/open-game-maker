import { isFitShortCode, type ShortLinkTarget } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp, makeDeps, type TestUser } from './helpers.js';

const user = (name: string, capability: 'creator' | 'player'): TestUser => ({
  kind: 'user',
  userId: `u-${name}`,
  email: `${name}@example.com`,
  displayName: name,
  platformRole: 'none',
  capability,
});
const owner = user('owner', 'creator');
const friend = user('friend', 'player');
const stranger = user('stranger', 'player');
const createdAt = '2026-11-01T00:00:00.000Z';
const snapshotId = 'snap_8f1c2a4e-5b6d-4c7e-9f00-1a2b3c4d5e01';

async function setup() {
  const deps = makeDeps();
  installUsers(deps, [owner, friend, stranger]);
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-1',
      slug: 'castle-game',
      ownerId: owner.userId,
      title: 'Castle Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt,
    })
    .run();
  deps.db.insert(schema.gameEarlyAccess).values({ gameId: 'g-1', userId: friend.userId }).run();
  deps.db
    .insert(schema.playSnapshots)
    .values({
      id: snapshotId,
      gameId: 'g-1',
      buildId: 'build_one',
      saveSchemaVersion: 1,
      payload: '{}',
      name: 'A moment',
      authorId: friend.userId,
      createdAt,
    })
    .run();
  const { app } = await makeApp(deps);
  const headers = (who: TestUser | null, address: string) => ({
    ...(who ? asUser(who.userId) : {}),
    'content-type': 'application/json',
    'x-forwarded-for': address,
  });
  const make = (target: unknown, who: TestUser | null = friend) =>
    app.request('/api/v1/short-links', {
      method: 'POST',
      headers: headers(who, '198.51.100.8'),
      body: JSON.stringify(target),
    });
  const open = (code: string, who: TestUser | null = friend, address = '198.51.100.8') =>
    app.request(`/api/v1/short-links/${code}`, { headers: headers(who, address) });
  const codeOf = async (target: ShortLinkTarget, who = friend) => {
    const answer = await make(target, who);
    expect(answer.status).toBe(201);
    return ((await answer.json()) as { path: string }).path.replace('/s/', '');
  };
  return { deps, make, open, codeOf };
}

const snapshot = { kind: 'snapshot', gameId: 'g-1', snapshotId } as const;
const task = { kind: 'task', source: 'g-1', ticket: '12' } as const;

it('leads a moment and a task to their own pages, and gives each one code', async () => {
  const { open, codeOf } = await setup();
  const code = await codeOf(snapshot);
  expect(isFitShortCode(code)).toBe(true);
  expect(await codeOf(snapshot)).toBe(code);
  expect(await (await open(code.toUpperCase())).json()).toEqual({
    path: `/g/g-1?build=build_one&snapshot=${snapshotId}`,
  });
  const scene = await codeOf({ ...snapshot, scenario: 'yard', seed: 7 });
  expect(scene).not.toBe(code);
  expect(await (await open(scene)).json()).toEqual({
    path: `/g/g-1?build=build_one&snapshot=${snapshotId}&scenario=yard&seed=7`,
  });
  expect(await (await open(await codeOf(task, owner), owner)).json()).toEqual({
    path: '/all/activity?ticket=g-1%2312',
  });
});

it('takes no address, whoever sends it', async () => {
  const { deps, make } = await setup();
  for (const target of [
    { ...snapshot, path: 'https://elsewhere.example' },
    { kind: 'page', path: '//elsewhere.example' },
    { ...task, ticket: '12&next=//elsewhere.example' },
    { ...snapshot, snapshotId: '../elsewhere' },
    { ...snapshot, scenario: '../elsewhere?x=//elsewhere.example' },
  ])
    await make(target, owner);
  for (const { path } of deps.db.select().from(schema.shortLinks).all()) expect(path).not.toContain('elsewhere');
});

it('makes a link only for somebody who can open its page', async () => {
  const { make, open, codeOf } = await setup();
  expect((await make(snapshot, null)).status).toBe(401);
  expect((await make(snapshot, stranger)).status).toBe(403);
  expect((await make(task, friend)).status).toBe(403);
  expect((await make({ ...task, source: 'no-game' }, owner)).status).toBe(404);
  expect((await open(await codeOf(snapshot), null)).status).toBe(401);
});

it('ends with the moment, and with the game', async () => {
  const { deps, open, codeOf } = await setup();
  const [moment, work] = [await codeOf(snapshot), await codeOf(task, owner)];
  deps.db.delete(schema.playSnapshots).where(eq(schema.playSnapshots.id, snapshotId)).run();
  expect((await open(moment)).status).toBe(404);
  expect((await open(work, owner)).status).toBe(200);
  deps.db.delete(schema.games).run();
  expect((await open(work, owner)).status).toBe(404);
});

it('takes no code after ten wrong ones in an hour, and logs none', async () => {
  const { deps, open, codeOf } = await setup();
  const logged: unknown[] = [];
  deps.log = (line) => void logged.push(line);
  const code = await codeOf(snapshot);
  for (let tries = 0; tries < 10; tries += 1) expect((await open('00bb00')).status).toBe(404);
  expect((await open(code)).status).toBe(429);
  expect((await open(code, friend, '203.0.113.9')).status).toBe(429);
  expect((await open(code, stranger)).status).toBe(429);
  expect((await open(code, stranger, '203.0.113.9')).status).toBe(200);
  expect(JSON.stringify(logged)).toContain('/api/v1/short-links/:token');
  for (const secret of [code, '00bb00']) expect(JSON.stringify(logged)).not.toContain(secret);
});

it('makes no more than 200 links an hour for one account', async () => {
  const { make } = await setup();
  for (let seed = 0; seed < 200; seed += 1)
    expect((await make({ ...snapshot, scenario: 'yard', seed })).status).toBe(201);
  expect((await make({ ...snapshot, scenario: 'yard', seed: 200 })).status).toBe(429);
  expect((await make(snapshot, owner)).status).toBe(201);
});
