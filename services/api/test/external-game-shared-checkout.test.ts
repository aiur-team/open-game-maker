import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { createGameRow } from '../src/games/games.js';
import { X, seededApp } from './admin-fixture.js';
import { asUser } from './helpers.js';

const repository = 'example/open-games';
const origin = `git@github.com:${repository}.git`;

function gitIn(root: string) {
  return (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const { app, deps } = await seededApp();
  const remote = testTempDir('external-source-remote-');
  const checkout = testTempDir('external-source-checkout-');
  const remoteGit = gitIn(remote);
  const git = gitIn(checkout);
  const message = join(testTempDir('external-source-message-'), 'message');
  writeFileSync(message, 'Test import\n');
  const commit = () =>
    remoteGit('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-F', message);

  remoteGit('init', '--quiet', '-b', 'main');
  writeFileSync(join(remote, 'README.md'), 'Original checkout');
  remoteGit('add', 'README.md');
  commit();
  const checkoutRevision = remoteGit('rev-parse', 'HEAD');
  git('clone', '--quiet', remote, '.');
  git('checkout', '--quiet', '--detach');
  git('remote', 'set-url', 'origin', origin);
  // Keep the effective remote URL GitHub-shaped while SSH serves a real local repository.
  const ssh = join(testTempDir('external-source-ssh-'), 'ssh');
  writeFileSync(ssh, '#!/bin/sh\nexec git upload-pack "$1"\n', { mode: 0o700 });
  vi.stubEnv('GIT_SSH_COMMAND', `${shellQuote(ssh)} ${shellQuote(remote)}`);
  vi.stubEnv('GIT_SSH_VARIANT', 'ssh');

  // The import's pin must be checked against the fetched commit, too.
  writeFileSync(join(remote, 'README.md'), 'Upstream source');
  remoteGit('add', 'README.md');
  commit();
  const revision = remoteGit('rev-parse', 'HEAD');

  /* The owner may read a private original, so the name is there. */
  deps.config.instanceOwnerId = X.creator.userId;
  const imported = createGameRow(deps.db, {
    ownerId: X.creator.userId,
    title: 'Imported game',
    repoVisibility: 'private',
    repository: { owner: 'example', name: 'open-games' },
  });
  const native = createGameRow(deps.db, {
    ownerId: X.creator.userId,
    title: 'Native game',
    repoVisibility: 'private',
    repository: { owner: 'example', name: 'open-games' },
  });
  deps.db
    .insert(schema.gameDaemons)
    .values({
      slug: imported.slug!,
      repo: repository,
      checkoutPath: checkout,
      unit: 'fixture',
      envFile: '/fixture',
      port: 34567,
      status: 'stopped',
      createdAt: '2026-12-15T12:00:00.000Z',
    })
    .run();

  const recipe = `${imported.githubPath}/ogm.import-recipe.json`;
  mkdirSync(join(remote, imported.githubPath!), { recursive: true });
  mkdirSync(join(remote, native.githubPath!), { recursive: true });
  writeFileSync(join(remote, recipe), JSON.stringify({ upstream: { repository: 'upstream/example', revision } }));
  writeFileSync(join(remote, imported.githubPath!, 'README.md'), 'Imported game');
  writeFileSync(join(remote, native.githubPath!, 'README.md'), 'Native game');
  remoteGit('add', 'games');
  commit();

  const source = (id: string) =>
    app.request(`/api/v1/games/${id}/external-source`, { headers: asUser(X.creator.userId) });
  return { source, imported, native, checkout, git, remoteGit, commit, checkoutRevision, revision, recipe };
}

it('reads a newly imported game from remote main while the shared checkout remains detached and untouched', async () => {
  const { source, imported, native, git, checkoutRevision, revision, checkout } = await fixture();
  writeFileSync(join(checkout, 'README.md'), 'Local changes');
  const fetchHead = join(checkout, '.git', 'FETCH_HEAD');
  const previousFetchHead = `${checkoutRevision}\t\tbranch 'main' of ${origin}\n`;
  writeFileSync(fetchHead, previousFetchHead);
  const [response, nativeResponse] = await Promise.all([source(imported.id), source(native.id)]);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    imported: true,
    upstream: 'upstream/example',
    fork: repository,
    importedRevision: revision,
    verified: false,
  });
  expect(nativeResponse.status).toBe(200);
  expect(await nativeResponse.json()).toEqual({ imported: false });
  expect(git('rev-parse', 'HEAD')).toBe(checkoutRevision);
  expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
  expect(git('rev-parse', 'refs/remotes/origin/main')).toBe(checkoutRevision);
  expect(git('status', '--porcelain')).toBe('M README.md');
  expect(readFileSync(join(checkout, 'README.md'), 'utf8')).toBe('Local changes');
  expect(readFileSync(fetchHead, 'utf8')).toBe(previousFetchHead);
});

it('returns not imported for a native game added after the shared checkout became detached', async () => {
  const { source, native } = await fixture();
  const response = await source(native.id);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ imported: false });
});

it('uses remote main when an outdated shared checkout still contains a deleted recipe', async () => {
  const { source, imported, git, remoteGit, commit, recipe } = await fixture();
  git('fetch', '--quiet', 'origin', 'main');
  git('checkout', '--quiet', '--detach', 'origin/main');
  const staleHead = git('rev-parse', 'HEAD');
  const before = await source(imported.id);
  expect(before.status).toBe(200);
  expect(await before.json()).toMatchObject({ imported: true });
  remoteGit('rm', '--quiet', recipe);
  commit();
  const response = await source(imported.id);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ imported: false });
  expect(git('rev-parse', 'HEAD')).toBe(staleHead);
});

it('reports a failed refresh even when the previous main ref is available', async () => {
  const { source, imported, remoteGit } = await fixture();
  const before = await source(imported.id);
  expect(before.status).toBe(200);
  expect(await before.json()).toMatchObject({ imported: true });
  remoteGit('branch', '--move', 'other');
  const response = await source(imported.id);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: 'checkout_unavailable' });
});

it('does not use a repository-level import receipt as provenance for a native game folder', async () => {
  const { source, native, checkout, revision, git } = await fixture();
  git('fetch', '--quiet', 'origin', 'main');
  git('checkout', '--quiet', '--detach', 'origin/main');
  writeFileSync(
    join(checkout, '.git', 'ogm-import.json'),
    JSON.stringify({
      version: 1,
      status: 'forked',
      upstream: { repository: 'upstream/example', revision },
      fork: { repository, head: revision, initialHead: revision },
    }),
  );
  const response = await source(native.id);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ imported: false });
});
