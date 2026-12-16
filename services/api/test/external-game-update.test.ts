import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { createGameRow } from '../src/games/games.js';
import { X, seededApp } from './admin-fixture.js';
import { asUser } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());
let nextSourceId = 123;

async function fixture(record = true) {
  const sourceId = nextSourceId++;
  const { app, deps } = await seededApp();
  const checkout = testTempDir('external-update-');
  const git = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  const message = join(testTempDir('external-message-'), 'message');
  writeFileSync(message, `Test import ${randomUUID()}\n`);
  git('init', '--quiet', '-b', 'main');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '--allow-empty',
    '-F',
    message,
    '--quiet',
  );
  const revision = git('rev-parse', 'HEAD');
  writeFileSync(
    join(checkout, 'ogm.import-recipe.json'),
    JSON.stringify({ upstream: { repository: 'upstream/example', revision } }),
  );
  git('add', 'ogm.import-recipe.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-F', message, '--quiet');
  git('remote', 'add', 'origin', 'https://github.com/its-everdred/imported-game.git');
  const game = createGameRow(deps.db, {
    ownerId: X.creator.userId,
    title: 'Imported game',
    repoVisibility: 'private',
    repository: { owner: 'its-everdred', name: 'imported-game' },
  });
  deps.db
    .update(schema.games)
    .set({ githubPath: '', repoUrl: 'https://github.com/its-everdred/imported-game' })
    .where(eq(schema.games.id, game.id))
    .run();
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: game.slug!,
      repo: 'its-everdred/imported-game',
      checkoutPath: checkout,
      unit: 'fixture',
      envFile: '/fixture',
      port: 34567,
      status: 'stopped',
      createdAt: '2026-12-15T12:00:00.000Z',
    })
    .run();
  const id = `imp_${randomUUID()}`;
  if (record)
    deps.db
      .insert(schema.gameImports)
      .values({
        id,
        requestedBy: X.admin.userId,
        idempotencyKey: 'fixture',
        revision: 1,
        request: { upstreamUrl: 'https://github.com/upstream/example', slug: 'imported-game', title: game.title },
        view: {
          schemaVersion: 1,
          id,
          revision: 1,
          attempt: 1,
          status: 'complete',
          currentStage: 'complete',
          source: { repository: 'upstream/example', id: sourceId, revision },
          target: {
            repository: 'its-everdred/imported-game',
            visibility: 'private',
            id: 456,
            revision: '2'.repeat(40),
          },
          blockers: [],
          receipts: [],
          gameId: game.id,
          cancelRequested: false,
          updatedAt: '2026-12-15T12:00:00.000Z',
        },
      })
      .run();
  return { app, deps, game, git, revision, checkout, sourceId, message };
}

it('reports checkout failures instead of silently hiding source information', async () => {
  const { app, deps, game, checkout } = await fixture(false);
  deps.db
    .update(schema.gameDaemons)
    .set({ checkoutPath: join(checkout, 'missing-checkout') })
    .where(eq(schema.gameDaemons.slug, game.slug!))
    .run();
  const response = await app.request(`/api/v1/games/${game.id}/external-source`, { headers: asUser(X.creator.userId) });
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: 'checkout_unavailable' });
});

it('checks a committed pin after an integration is squash merged', async () => {
  const { app, game, git, revision, checkout, sourceId, message } = await fixture();
  git('checkout', '--quiet', '-b', 'upstream-update');
  writeFileSync(join(checkout, 'upstream-file.txt'), 'updated');
  git('add', 'upstream-file.txt');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-F', message, '--quiet');
  const newPin = git('rev-parse', 'HEAD');
  git('checkout', '--quiet', 'main');
  git('merge', '--quiet', '--squash', 'upstream-update');
  writeFileSync(
    join(checkout, 'ogm.import-recipe.json'),
    JSON.stringify({ upstream: { repository: 'upstream/example', revision: newPin } }),
  );
  git('add', 'ogm.import-recipe.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-F', message, '--quiet');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/repos/upstream/example')) return Response.json({ id: sourceId });
      if (url.includes(`/compare/${revision}...${newPin}`)) return Response.json({ status: 'ahead', behind_by: 0 });
      if (url.endsWith('/commits?per_page=1')) return Response.json([{ sha: newPin }]);
      throw new Error(`unexpected URL ${url}`);
    }),
  );
  const response = await app.request(`/api/v1/games/${game.id}/upstream-update`, { headers: asUser(X.creator.userId) });
  expect(await response.json()).toEqual({ status: 'upToDate' });
});

it('recognizes the local record written by the recipe import workflow', async () => {
  const { app, game, git, revision, checkout, message } = await fixture(false);
  git('rm', '--quiet', 'ogm.import-recipe.json');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-F', message, '--quiet');
  git('checkout', '--quiet', '--detach');
  writeFileSync(
    join(checkout, '.git', 'ogm-import.json'),
    JSON.stringify({
      version: 1,
      status: 'forked',
      upstream: { repository: 'upstream/example', revision },
      fork: { repository: 'its-everdred/imported-game', head: revision, initialHead: revision },
    }),
  );
  const response = await app.request(`/api/v1/games/${game.id}/external-source`, { headers: asUser(X.creator.userId) });
  expect(await response.json()).toMatchObject({ imported: true, upstream: 'upstream/example', verified: false });
});

it('retries a failed upstream request without caching the failure', async () => {
  const { app, game, revision, sourceId } = await fixture();
  let fail = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      if (fail) {
        fail = false;
        return new Response(null, { status: 503 });
      }
      return String(input).endsWith('/repos/upstream/example')
        ? Response.json({ id: sourceId })
        : Response.json([{ sha: revision }]);
    }),
  );
  const path = `/api/v1/games/${game.id}/upstream-update`;
  expect((await app.request(path, { headers: asUser(X.creator.userId) })).status).toBe(503);
  const retry = await app.request(path, { headers: asUser(X.creator.userId) });
  expect(await retry.json()).toEqual({ status: 'upToDate' });
});

it('reports a newer upstream revision only after comparing it with the committed import pin', async () => {
  const { app, game, revision, sourceId } = await fixture();
  const newer = 'a'.repeat(40);
  const fetcher = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/repos/upstream/example')) return Response.json({ id: sourceId });
    if (url.endsWith('/commits?per_page=1')) return Response.json([{ sha: newer }]);
    if (url.includes(`/compare/${revision}...${newer}`))
      return Response.json({ status: 'ahead', ahead_by: 2, behind_by: 0 });
    throw new Error(`unexpected URL ${url}`);
  });
  vi.stubGlobal('fetch', fetcher);
  const path = `/api/v1/games/${game.id}/upstream-update`;
  const response = await app.request(path, { headers: asUser(X.creator.userId) });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'available', currentRevision: revision, upstreamRevision: newer });
  expect(fetcher).toHaveBeenCalledTimes(3);
  const repeated = await app.request(path, { headers: asUser(X.creator.userId) });
  expect(await repeated.json()).toEqual({ status: 'available', currentRevision: revision, upstreamRevision: newer });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect((await app.request(path, { headers: asUser(X.player.userId) })).status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('does not treat a replacement upstream repository as the imported source', async () => {
  const { app, game } = await fixture();
  const fetcher = vi.fn(async () => Response.json({ id: 999 }));
  vi.stubGlobal('fetch', fetcher);
  const response = await app.request(`/api/v1/games/${game.id}/upstream-update`, { headers: asUser(X.creator.userId) });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'unknown' });
  expect(fetcher).toHaveBeenCalledOnce();
});

it('recognizes a manually registered import from its committed recipe', async () => {
  const { app, game, revision } = await fixture(false);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const response = await app.request(`/api/v1/games/${game.id}/external-source`, { headers: asUser(X.creator.userId) });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    imported: true,
    upstream: 'upstream/example',
    fork: 'its-everdred/imported-game',
    importedRevision: revision,
  });
  const check = await app.request(`/api/v1/games/${game.id}/upstream-update`, { headers: asUser(X.creator.userId) });
  expect(await check.json()).toEqual({ status: 'unknown' });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['upToDate', 'diverged'] as const)('reports %s without inventing an update', async (state) => {
  const { app, game, revision, sourceId } = await fixture();
  const head = state === 'upToDate' ? revision : 'b'.repeat(40);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/repos/upstream/example')) return Response.json({ id: sourceId });
      if (url.endsWith('/commits?per_page=1')) return Response.json([{ sha: head }]);
      return Response.json({ status: 'diverged', ahead_by: 1, behind_by: 1 });
    }),
  );
  const response = await app.request(`/api/v1/games/${game.id}/upstream-update`, { headers: asUser(X.creator.userId) });
  expect(await response.json()).toEqual({ status: state === 'upToDate' ? 'upToDate' : 'unknown' });
});

it('keeps the update unknown when the registered checkout points to another repository', async () => {
  const { app, game, git } = await fixture();
  git('remote', 'set-url', 'origin', 'https://github.com/someone/else.git');
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const response = await app.request(`/api/v1/games/${game.id}/upstream-update`, { headers: asUser(X.creator.userId) });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'unknown' });
  expect(fetcher).not.toHaveBeenCalled();
});
