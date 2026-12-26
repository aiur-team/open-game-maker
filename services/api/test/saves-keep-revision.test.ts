import { expect, it } from 'vitest';

import { asUser, installUsers, makeApp } from './helpers.js';
import { base, gameDeps, ids, lease, saveHeaders } from './saves-routes.fixture.js';

/* #4326: keep an unreadable revision for good at Start over, before any save names it. */

const otherUser = 'u_01BX5ZZKBKACTAV9WEVGEMMVRZ';

async function setup() {
  const deps = gameDeps();
  installUsers(deps, [
    { kind: 'user', userId: otherUser, email: 'other@example.test', platformRole: 'none', capability: 'player' },
  ]);
  const { app } = await makeApp(deps);
  expect((await lease(app)).status).toBe(200);
  const save = async (sequence: number) => {
    const response = await app.request(`${base}/auto`, {
      method: 'PUT',
      headers: saveHeaders(sequence, sequence - 1),
      body: new Uint8Array([sequence]),
    });
    expect(response.status).toBe(200);
  };
  const keep = (revision: number | string, user: string = ids.user) =>
    app.request(`${base}/auto/revisions/${revision}/keep`, { method: 'POST', headers: asUser(user) });
  const read = (revision: number) => app.request(`${base}/auto?revision=${revision}`, { headers: asUser(ids.user) });
  return { app, deps, save, keep, read };
}

it('keeps a revision through later saves, and keeping it again changes nothing', async () => {
  const { deps, save, keep, read } = await setup();
  await save(1);
  await save(2);
  const kept = await keep(1);
  expect(kept.status).toBe(200);
  expect(await kept.json()).toEqual({ revision: 1, kept: true });
  expect((await keep(1)).status).toBe(200);
  for (let sequence = 3; sequence <= 10; sequence++) await save(sequence);

  expect((await read(1)).status).toBe(200);
  // Revision 2 was not kept, so it went the usual way; the newest five stay.
  expect((await read(2)).status).toBe(404);
  const rows = deps.sqlite.prepare('SELECT revision FROM save_revisions ORDER BY revision').all() as {
    revision: number;
  }[];
  expect(rows.map((row) => row.revision)).toEqual([1, 6, 7, 8, 9, 10]);
});

it("finds nothing to keep in another player's saves, a missing revision, or a bad one", async () => {
  const { save, keep } = await setup();
  await save(1);
  expect((await keep(1, otherUser)).status).toBe(404);
  expect((await keep(9)).status).toBe(404);
  for (const bad of ['0', '-1', '1.5', 'x']) expect((await keep(bad)).status).toBe(404);
  const anonymous = await (await setup()).app.request(`${base}/auto/revisions/1/keep`, { method: 'POST' });
  expect(anonymous.status).toBe(401);
});

it('keeps only a few revisions per slot, so the player can still save', async () => {
  const { save, keep } = await setup();
  for (let revision = 1; revision <= 5; revision++) {
    await save(revision);
    expect((await keep(revision)).status).toBe(200);
  }
  await save(6);
  const refused = await keep(6);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: 'save_keep_limit' });
  expect((await keep(1)).status).toBe(200);
});

it('refuses a burst of keeps', async () => {
  const { save, keep } = await setup();
  await save(1);
  const statuses = [];
  for (let attempt = 0; attempt < 21; attempt++) statuses.push((await keep(1)).status);
  expect(statuses.slice(0, 20).every((status) => status === 200)).toBe(true);
  expect(statuses[20]).toBe(429);
});

it('still counts a kept revision toward the save quota', async () => {
  const { deps, save, keep } = await setup();
  await save(1);
  await keep(1);
  for (let sequence = 2; sequence <= 8; sequence++) await save(sequence);
  const { bytes } = deps.sqlite.prepare('SELECT SUM(length(payload)) AS bytes FROM save_revisions').get() as {
    bytes: number;
  };
  // One byte each: the kept revision 1 and the newest five, 4 through 8.
  expect(bytes).toBe(6);
});
