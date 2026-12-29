import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { ids } from './budget/fixture.js';
import { asUser, makeApp } from './helpers.js';
import { setup } from './scenes-fixture.js';

type Entry = { id: string; list?: string; label: string; body: unknown; createdBy: string; updatedAt: string };

const thing = (id: string, more: object = {}) => ({ id, enemy: 'spear', position: [3, 0, 2], ...more });
const FIGHT = [
  thing('a1', { data: { health: 150 } }),
  thing('a2', { enemy: 'boss', wave: 2, thing: { name: 'Doorman' } }),
  thing('a3', { data: { health: 20, tags: ['fast'] } }),
];

async function editor() {
  const deps = setup('/nonexistent');
  const { app } = await makeApp(deps);
  async function call<T = unknown>(method: string, path: string, body?: unknown, headers = asUser(ids.creator)) {
    const response = await app.request(`/api/v1/games/${ids.game}/editor${path}`, {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  }
  return {
    deps,
    call,
    save: (label = 'Spears', body: unknown = FIGHT) => call<Entry>('POST', '/saved/fight', { label, body }),
    list: async (kind = 'fight') => (await call<{ saved: Entry[] }>('GET', `/saved/${kind}`)).body.saved,
  };
}

it('stores a fight and reads back the same things, unknown keys included', async () => {
  const { save, list } = await editor();
  const created = await save('  Spears and a boss ');
  expect(created).toMatchObject({ status: 201, body: { label: 'Spears and a boss', createdBy: ids.creator } });
  expect(created.body.body).toEqual(FIGHT);
  expect(created.body).not.toHaveProperty('list');
  expect(await list()).toEqual([created.body]);
  expect(await list('preset')).toEqual([]);
});

it('stores a preset with its list', async () => {
  const { call, list } = await editor();
  const preset = { list: 'arena/settings', label: 'Calm', body: { values: { 'hero.hearts': 7 } } };
  expect(await call('POST', '/saved/preset', preset)).toMatchObject({ status: 201, body: preset });
  expect(await list('preset')).toEqual([expect.objectContaining(preset)]);
});

it('refuses another person the way the scene list does', async () => {
  const { call, save, list } = await editor();
  const { id } = (await save()).body;
  const headers = asUser(ids.other);
  const refusal = await call('GET', '/scenes', undefined, headers);
  expect(refusal.status).toBeGreaterThanOrEqual(400);
  for (const [method, path, body] of [
    ['GET', '/saved/fight'],
    ['POST', '/saved/fight', { label: 'Mine', body: FIGHT }],
    ['POST', '/saved/fight', 'not json'],
    ['PATCH', `/saved/fight/${id}`, { deleted: true }],
  ] as const)
    expect(await call(method, path, body, headers), `${method} ${path}`).toEqual(refusal);
  expect(await list()).toHaveLength(1);
});

it('refuses too many things, too long a label, too big a body and a 101st entry', async () => {
  const { call, save, list } = await editor();
  const many = (length: number) => Array.from({ length }, (_, i) => thing(`t${i}`));
  expect((await save('Full', many(500))).status).toBe(201);
  expect((await save('Over', many(501))).status).toBe(400);
  expect((await save('x'.repeat(60))).status).toBe(201);
  expect((await save('x'.repeat(61))).status).toBe(400);
  expect((await save('Heavy', [thing('a', { data: 'é'.repeat(100_000) })])).status).toBe(400);
  const preset = { list: 'arena/settings', label: 'Heavy', body: { values: { a: 'x'.repeat(32 * 1024) } } };
  expect((await call('POST', '/saved/preset', preset)).status).toBe(400);

  for (let i = 2; i < 100; i += 1) expect((await save(`Fight ${i}`)).status).toBe(201);
  expect(await save('One more')).toMatchObject({ status: 409, body: { error: 'saved_limit_reached' } });
  expect(await list()).toHaveLength(100);
  /* The limit is per kind. */
  const small = { list: 'arena/settings', label: 'Calm', body: { values: {} } };
  expect((await call('POST', '/saved/preset', small)).status).toBe(201);
});

it('keeps the limit when two saves arrive at once, and does not count deleted entries', async () => {
  const { call, save, list } = await editor();
  const first = (await save('First')).body;
  for (let i = 1; i < 99; i += 1) await save(`Fight ${i}`);
  const both = await Promise.all([save('A'), save('B')]);
  expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(await list()).toHaveLength(100);

  await call('PATCH', `/saved/fight/${first.id}`, { deleted: true });
  expect((await save('In its place')).status).toBe(201);
  /* Bringing one back needs a place too. */
  expect((await call('PATCH', `/saved/fight/${first.id}`, { deleted: false })).status).toBe(409);
});

it('deletes and brings back, and changes an entry in place', async () => {
  const { call, save, list } = await editor();
  const { id } = (await save()).body;
  const patch = (body: unknown, entry = id) => call<Entry>('PATCH', `/saved/fight/${entry}`, body);

  expect((await patch({ deleted: true })).status).toBe(200);
  expect(await list()).toEqual([]);
  expect((await patch({ label: 'Hidden' })).status).toBe(404);
  expect((await patch({ deleted: false })).status).toBe(200);
  expect(await list()).toEqual([expect.objectContaining({ id, label: 'Spears', body: FIGHT })]);

  const body = [...FIGHT, thing('a4')];
  expect((await patch({ body })).status).toBe(200);
  expect(await list()).toEqual([expect.objectContaining({ id, label: 'Spears', body })]);
  expect((await patch({ deleted: true }, 'missing')).status).toBe(404);
  expect((await call('PATCH', `/saved/preset/${id}`, { deleted: true })).status).toBe(404);
});

it('keeps the newest hundred deleted entries, and none of them costs a saved one', async () => {
  const { deps, call, save, list } = await editor();
  await save('Kept');
  const deleted: string[] = [];
  for (let i = 0; i <= 100; i += 1) {
    const { id } = (await save(`Fight ${i}`)).body;
    await call('PATCH', `/saved/fight/${id}`, { deleted: true });
    /* One millisecond can hold several of these. */
    const deletedAt = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    if (i < 100) deps.db.update(schema.editorSaved).set({ deletedAt }).where(eq(schema.editorSaved.id, id)).run();
    deleted.push(id);
  }
  expect(deps.db.select().from(schema.editorSaved).all()).toHaveLength(101);
  expect((await list()).map(({ label }) => label)).toEqual(['Kept']);
  const back = (id: string) => call('PATCH', `/saved/fight/${id}`, { deleted: false });
  expect((await back(deleted[0]!)).status).toBe(404);
  expect((await back(deleted[1]!)).status).toBe(200);
  expect((await back(deleted[100]!)).status).toBe(200);
});

it('answers a body of the wrong shape with 400', async () => {
  const { call, save } = await editor();
  const { id } = (await save()).body;
  for (const [method, path, body] of [
    ['POST', '/saved/fight', 'not json'],
    ['POST', '/saved/fight', {}],
    ['POST', '/saved/fight', { label: '  ', body: FIGHT }],
    ['POST', '/saved/fight', { label: 'x', body: { values: {} } }],
    ['POST', '/saved/fight', { label: 'x', body: [{ id: 'a' }] }],
    ['POST', '/saved/fight', { label: 'x', body: FIGHT, list: 'arena/settings' }],
    ['POST', '/saved/preset', { label: 'x', body: { values: {} } }],
    ['POST', '/saved/preset', { list: 'l', label: 'x', body: FIGHT }],
    ['POST', '/saved/wave', { label: 'x', body: FIGHT }],
    ['PATCH', `/saved/fight/${id}`, { deleted: 'yes' }],
    ['PATCH', `/saved/fight/${id}`, { kind: 'preset' }],
  ] as const)
    expect((await call(method, path, body)).status, `${method} ${path} ${JSON.stringify(body)}`).toBe(400);
});

it('drops the rows with their game', async () => {
  const { deps, save } = await editor();
  await save();
  deps.db.delete(schema.games).where(eq(schema.games.id, ids.game)).run();
  expect(deps.db.select().from(schema.editorSaved).all()).toEqual([]);
});
