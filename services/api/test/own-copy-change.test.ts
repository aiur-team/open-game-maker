import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { offersAsCommits } from '../src/forks/offer-switch.js';
import { forker } from './forks-offer-fixtures.js';
import { asUser } from './helpers.js';
import { ownRepositories } from './own-repositories.js';
import { ids } from './release-fixtures.js';

afterEach(() => {
  offersAsCommits.on = false;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SHA = 'c'.repeat(40);
const change = { base: SHA, title: 'Jump', description: '', files: [{ path: 'src/main.js', content: 'dHdvCg==' }] };

/** The forker may edit the original and has a copy of it; each has a repository of its own. */
async function world() {
  const context = await ownRepositories();
  const { deps, app, forkId } = context;
  Object.assign(deps.config, { commitInternalUrl: 'http://commit.test', commitServiceToken: 'x'.repeat(32) });
  const handed: string[] = [];
  const read = { answer: { ok: true, sha: SHA } as object };
  vi.stubGlobal('fetch', async (_: unknown, init: RequestInit) => {
    const op = JSON.parse(init.body as string) as { kind: string; gameId: string };
    if (op.kind === 'read_offer') return Response.json(read.answer);
    handed.push(op.gameId);
    return Response.json({ ok: true, sha: SHA, change: 12, ticket: 11 });
  });
  const { email } = forker;
  const at = new Date('2026-12-01T00:00:00.000Z');
  deps.db
    .insert(schema.user)
    .values({ id: forker.userId, name: forker.displayName, email, emailVerified: true, createdAt: at, updatedAt: at })
    .onConflictDoNothing()
    .run();
  const grant = { gameId: ids.game, email, access: 'edit' as const, updatedBy: ids.user, updatedAt: '2026-12-01' };
  deps.db.insert(schema.gameAccess).values(grant).onConflictDoNothing().run();
  const send = async (gameId: string, userId = forker.userId, more = {}) => {
    const headers = { ...asUser(userId), 'content-type': 'application/json' };
    const body = JSON.stringify({ ...change, ...more });
    const response = await app.request(`/api/v1/games/${gameId}/changes`, { method: 'POST', headers, body });
    return { status: response.status, body: (await response.json()) as { error?: string; details?: unknown } };
  };
  const title = deps.db.select().from(schema.games).where(eq(schema.games.id, forkId)).get()!;
  return { ...context, handed, read, send, copy: { id: forkId, slug: title.slug!, title: title.title } };
}

it('sends the change of an editor to their own copy, and takes it there', async () => {
  const { send, handed, copy, forkId } = await world();
  expect(await send(ids.game)).toMatchObject({ status: 409, body: { error: 'own_copy_first', details: { copy } } });
  expect(handed).toEqual([]);
  expect((await send(forkId)).status).toBe(201);
  expect(handed).toEqual([forkId]);
});

it('takes the owner’s change, and one that replaces a change from before', async () => {
  const { send, handed } = await world();
  expect((await send(ids.game, ids.user)).status).toBe(201);
  expect((await send(ids.game, forker.userId, { change: 12 })).status).toBe(201);
  expect(handed).toEqual([ids.game, ids.game]);
});

it('takes the change of an editor who has no copy', async () => {
  const { send, set, forkId, handed } = await world();
  set(forkId, { ownerId: ids.user });
  expect((await send(ids.game)).status).toBe(201);
  expect(handed).toEqual([ids.game]);
});

it.each([
  ['shares no commit with the original', { ok: false, unrelated: true, error: { code: 'x', message: 'x' } }],
  ['can’t be read now', { nothing: true }],
])('takes the change when the copy %s', async (_why, answer) => {
  const { send, read, handed } = await world();
  read.answer = answer;
  expect((await send(ids.game)).status).toBe(201);
  expect(handed).toEqual([ids.game]);
});

it('changes nothing while code can’t travel in an offer', async () => {
  const { send, set, forkId } = await world();
  set(forkId, { githubPath: 'games/spooky' });
  expect((await send(ids.game)).status).toBe(201);
  set(forkId, { githubPath: '' });
  offersAsCommits.on = false;
  expect((await send(ids.game)).status).toBe(201);
});
