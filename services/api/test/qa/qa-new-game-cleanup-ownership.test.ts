import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { createGameRow } from '../../src/games/games.js';
import { readQaState } from '../../src/qa/state.js';
import { deleteQaNewGame } from '../../src/qa/unprovisioned-games.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['a game owned by someone else', 'owner', 404, 'qa_game_not_found'],
  ['a game without the test flag', 'flag', 404, 'qa_game_not_found'],
  ["a game pointed at another game's folder", 'folder', 409, 'qa_game_slug_mismatch'],
  ['a game whose folder is also registered to someone else', 'duplicate', 409, 'qa_game_cleanup_mismatch'],
] as const)('refuses cleanup of %s before contacting the commit service', async (_, mismatch, status, error) => {
  const remote = vi.fn(async () => new Response(JSON.stringify({ ready: true }), { status: 200 }));
  vi.stubGlobal('fetch', remote);
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const headers = { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN };
  expect(
    (
      await app.request('/internal/qa/session', {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: 'qa-health-maker@app.example.test' }),
      })
    ).status,
  ).toBe(200);
  const qa = readQaState(deps.db)!;
  const game = createGameRow(deps.db, { ownerId: qa.userId, title: 'QA unfinished', repoVisibility: 'private' });
  const other = createGameRow(deps.db, { ownerId: 'another-user', title: 'Real game', repoVisibility: 'private' });
  const update = (id: string, values: Partial<typeof schema.games.$inferInsert>) =>
    deps.db.update(schema.games).set(values).where(eq(schema.games.id, id)).run();
  const find = (id: string) => deps.db.select().from(schema.games).where(eq(schema.games.id, id)).get()!;
  update(game.id, { githubOwner: 'instance', githubRepo: 'games', repoUrl: 'https://github.com/instance/games' });
  const path = `/internal/qa/new-games/${game.id}`;
  expect((await app.request(path, { headers })).status).toBe(200);
  if (mismatch === 'owner') update(game.id, { ownerId: 'another-user' });
  if (mismatch === 'flag') update(game.id, { test: false });
  if (mismatch === 'folder') update(game.id, { githubPath: other.githubPath });
  if (mismatch === 'duplicate') update(other.id, { githubPath: game.githubPath });
  if (mismatch === 'flag') {
    const inventory = await app.request('/internal/qa/new-games', { headers });
    expect(inventory.status).toBe(200);
    expect(await inventory.json()).toMatchObject({ games: [{ id: game.id }] });
  }
  const before = [find(game.id), find(other.id)];
  const report = await app.request(path, { headers });
  expect(report.status).toBe(status);
  expect(await report.json()).toMatchObject({ error });
  const response = await app.request(path, {
    method: 'DELETE',
    headers,
    body: JSON.stringify({
      folder: find(game.id).githubPath,
      repo: 'instance/games',
      jobs: [],
      tickets: [],
      sessions: [],
      remoteClean: true,
      daemonStopped: true,
      fenceOwner: 'run-1',
    }),
  });
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
  expect(remote).not.toHaveBeenCalled();
  expect([find(game.id), find(other.id)]).toEqual(before);
});

it('lists and removes what the second test maker made, with the same checks', async () => {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  const headers = { 'content-type': 'application/json', 'x-ogm-internal': INTERNAL_TOKEN };
  const signIn = async (role: string) => {
    const email = `qa-health-${role}@app.example.test`;
    const body = JSON.stringify({ email });
    expect((await app.request('/internal/qa/session', { method: 'POST', headers, body })).status).toBe(200);
    return deps.db.select().from(schema.user).where(eq(schema.user.email, email)).get()!.id;
  };
  await signIn('maker');
  const second = await signIn('maker-2');
  const game = createGameRow(deps.db, { ownerId: second, title: 'Second', repoVisibility: 'private' });
  const listed = async () =>
    ((await (await app.request('/internal/qa/new-games', { headers })).json()) as { games: { id: string }[] }).games;
  const path = `/internal/qa/new-games/${game.id}`;
  const report = async () => (await app.request(path, { headers })).status;
  const allowed = (values: Partial<typeof schema.allowedUsers.$inferInsert>) =>
    deps.db
      .update(schema.allowedUsers)
      .set(values)
      .where(eq(schema.allowedUsers.email, 'qa-health-maker-2@app.example.test'))
      .run();

  expect(await listed()).toEqual([{ id: game.id, maker: 'maker-2' }]);
  expect(await report()).toBe(200);
  /* An address that a person holds, or another role, is no test maker. */
  allowed({ addedBy: 'a-person' });
  expect([await listed(), await report()]).toEqual([[], 404]);
  allowed({ addedBy: 'qa-health', role: 'player' });
  expect([await listed(), await report()]).toEqual([[], 404]);
  allowed({ role: 'maker' });

  const expected = { folder: game.githubPath!, repo: 'instance/games', jobs: [], tickets: [], sessions: [] };
  deleteQaNewGame(deps.db, game.id, expected, deps.config);
  expect(await listed()).toEqual([]);
});
