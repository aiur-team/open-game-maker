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
  /* The owner may read a private original, so the name is there. */
  deps.config.instanceOwnerId = X.creator.userId;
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

it('checks the remote source even when the local checkout points elsewhere', async () => {
  const { app, game, git, revision } = await fixture();
  git('remote', 'set-url', 'origin', 'https://github.com/someone/else.git');
  const newer = 'b'.repeat(40);
  const fetcher = vi.fn(async () =>
    Response.json({ status: 'available', currentRevision: revision, upstreamRevision: newer }),
  );
  vi.stubGlobal('fetch', fetcher);
  const response = await app.request(`/api/v1/games/${game.id}/upstream-update`, { headers: asUser(X.creator.userId) });
  expect(await response.json()).toEqual({ status: 'available', currentRevision: revision, upstreamRevision: newer });
  expect(fetcher).toHaveBeenCalledOnce();
});
