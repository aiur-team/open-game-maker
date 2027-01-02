import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { recordImport } from '../src/game-imports/origin.js';
import { archiveGameRepository } from '../src/games/repository-archive.js';
import { fork, foldSha, releaseId, world } from './forks-fixtures.js';
import { asUser, INTERNAL_TOKEN } from './helpers.js';
import { ids, now } from './release-fixtures.js';

type World = Awaited<ReturnType<typeof world>>;

/* #4714: the games of other people that the instance can hold, each in a repository of its own. */
const kinds = ['LÖVE', 'Godot', 'GBA', 'archive'];

function imported({ deps }: World, name = 'imported-game') {
  const id = `imp_${randomUUID()}`;
  const repository = { githubOwner: 'its-everdred', githubRepo: name, githubPath: '' };
  deps.db
    .update(schema.games)
    .set({
      ...repository,
      repoUrl: `https://github.com/its-everdred/${name}`,
      repoVisibility: 'private',
      publishedReleaseId: releaseId,
    })
    .where(eq(schema.games.id, ids.game))
    .run();
  deps.db
    .insert(schema.gameImports)
    .values({
      ...{ id, requestedBy: ids.user, idempotencyKey: id, revision: 1 },
      request: { upstreamUrl: 'https://github.com/upstream/example', slug: name, title: name },
      view: {
        ...{ schemaVersion: 1, id, revision: 1, attempt: 1, status: 'complete', currentStage: 'complete' },
        source: { repository: 'upstream/example', id: 123, revision: '1'.repeat(40) },
        target: { repository: `its-everdred/${name}`, visibility: 'private', id: 456, revision: '2'.repeat(40) },
        ...{ blockers: [], receipts: [], gameId: ids.game, cancelRequested: false, updatedAt: now },
      },
    })
    .run();
}

const record = ({ app }: World, body: object, token = INTERNAL_TOKEN, ref = ids.game) =>
  app.request(`/internal/operator/games/${ref}/terms`, {
    method: 'PUT',
    headers: { 'x-ogm-internal': token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const offered = async ({ app }: World) => {
  const response = await app.request(`/api/v1/games/${ids.game}/forks`, { headers: asUser(ids.user) });
  return (await response.json()) as Record<string, unknown>;
};

const copies = ({ deps }: World) =>
  deps.db.select().from(schema.games).where(eq(schema.games.forkedFromGameId, ids.game)).all();

it.each(kinds)('refuses a %s import until its terms are recorded', async () => {
  const context = await world();
  imported(context);
  const response = await fork(context.app, { visibility: 'private' });
  expect([response.status, await response.json()]).toEqual([409, { error: 'terms_not_recorded' }]);
  expect(await offered(context)).toMatchObject({ forkReleaseId: null, forkRefusal: 'terms_not_recorded' });
  expect(context.commit).not.toHaveBeenCalled();
  expect(copies(context)).toEqual([]);
});

it('refuses a copy of a game that was imported by its name until its terms are recorded', async () => {
  const context = await world();
  recordImport(context.deps.db, ids.game, 'someone/lantern-game');
  const response = await fork(context.app, { visibility: 'private' });
  expect([response.status, await response.json()]).toEqual([409, { error: 'terms_not_recorded' }]);
  expect(context.commit).not.toHaveBeenCalled();
  expect((await record(context, { copies: 'allowed', reason: 'zlib licence' })).status).toBe(200);
  expect((await fork(context.app, { visibility: 'private' })).status).toBe(201);
});

it('refuses a game whose recorded terms forbid copies, and passes on what the author says', async () => {
  const context = await world();
  imported(context);
  const reason = 'The author asks that nobody shares changed copies.';
  expect((await record(context, { copies: 'forbidden', reason })).status).toBe(200);
  const response = await fork(context.app, { visibility: 'private' });
  expect([response.status, await response.json()]).toEqual([403, { error: 'terms_forbid_copy', terms: reason }]);
  expect(await offered(context)).toMatchObject({ forkRefusal: 'terms_forbid_copy', forkTerms: reason });
  expect(context.commit).not.toHaveBeenCalled();
});

it('forks an import whose terms allow it into the private repository the commit service made', async () => {
  const context = await world();
  imported(context);
  const terms = { copies: 'allowed', reason: 'zlib licence' } as const;
  await record(context, terms);
  expect(await offered(context)).toMatchObject({ forkRefusal: null, forkTerms: null });
  const repository = { owner: 'its-everdred', name: 'spooky-fork' };
  context.commit.mockResolvedValueOnce({ ok: true, sha: 'd'.repeat(40), repository });
  const response = await fork(context.app, { visibility: 'public' });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ game: { visibility: 'private' } });
  expect(context.commit.mock.calls[0]![0]).toMatchObject({
    kind: 'create_game',
    from: { gameId: ids.game, sha: foldSha, copyAllowed: true },
  });
  expect(copies(context)).toEqual([
    expect.objectContaining({
      ...{ githubOwner: 'its-everdred', githubRepo: 'spooky-fork', githubPath: '' },
      ...{ repoUrl: 'https://github.com/its-everdred/spooky-fork', repoVisibility: 'private', copyTerms: terms },
    }),
  ]);
});

it('tells whoever runs the studio where the original holds what a copy may not get, and not what', async () => {
  const context = await world();
  const directory = mkdtempSync(join(tmpdir(), 'attention-'));
  vi.stubEnv('OGM_ASSET_CDN_ATTENTION', join(directory, 'attention.md'));
  const pastLeft = {
    why: 'found' as const,
    found: [{ path: 'old/.env', commit: 'a'.repeat(40), sha256: 'b'.repeat(64), what: 'key' as const }],
  };
  context.commit.mockResolvedValueOnce({ ok: true, sha: 'd'.repeat(40), pastLeft });
  try {
    const response = await fork(context.app);
    expect(response.status).toBe(201);
    expect(JSON.stringify(await response.json())).not.toContain('.env');
    expect(readFileSync(join(directory, 'attention.md'), 'utf8')).toMatch(
      new RegExp(`copy \\S+ of ${ids.game} starts from one commit: .*; a key in old/\\.env @aaaaaaaaa\\n$`, 'u'),
    );
  } finally {
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true });
  }
});

it('forks a game of this instance without recorded terms, and says nothing of them to the commit service', async () => {
  const context = await world();
  expect((await fork(context.app)).status).toBe(201);
  const [operation] = context.commit.mock.calls[0]!;
  expect(operation).toMatchObject({ from: { gameId: ids.game, sha: foldSha } });
  expect(operation).not.toHaveProperty('from.copyAllowed');
});

it('archives the repository of a deleted fork when New Game makes none of its own', async () => {
  const { deps } = await world();
  deps.config.newGameOwnRepository = false;
  const log = vi.spyOn(deps, 'log');
  const game = deps.db.select().from(schema.games).where(eq(schema.games.id, ids.game)).get()!;
  const own = { ...game, githubPath: '', repoUrl: 'https://github.com/its-everdred/spooky-fork' };
  await archiveGameRepository(deps, own, true);
  expect(log).not.toHaveBeenCalled();
  /* The fixture has no commit service to ask, which the log then says. */
  await archiveGameRepository(deps, { ...own, forkedFromGameId: 'g_original' }, true);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'game-repository-archive-failed' }));
});

it('records terms for the operator only, and only complete ones', async () => {
  const context = await world();
  const terms = { copies: 'allowed', reason: 'MIT' };
  expect((await record(context, terms, 'wrong')).status).toBe(401);
  expect((await record(context, { copies: 'allowed', reason: ' ' })).status).toBe(400);
  expect((await record(context, terms, INTERNAL_TOKEN, 'nothing')).status).toBe(404);
  expect(await (await record(context, terms)).json()).toEqual({ gameId: ids.game, ...terms, before: null });
});
