import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { createLibraryInventory } from '@ogm/asset-cards';

import { checkLocalBoundary } from '../../src/boundary/local.js';
import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import { contextWith } from '../helpers.js';
import { committedGitTree } from '../publish-gate/git-tree-fixture.js';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('matches the publish gate for the same committed game tree', async () => {
  const root = mkdtempSync(join(tmpdir(), 'local-boundary-'));
  roots.push(root);
  const repo = join(root, 'repo');
  const game = join(repo, 'games', 'alpha');
  mkdirSync(join(game, 'docs'), { recursive: true });
  writeFileSync(join(game, 'assets.lock.json'), JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }));
  const assetsRoot = join(root, 'library');
  mkdirSync(join(assetsRoot, 'packs'), { recursive: true });
  writeFileSync(join(assetsRoot, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  writeFileSync(join(game, 'assets.inventory.json'), await createLibraryInventory(assetsRoot, []));
  mkdirSync(join(assetsRoot, 'packs', 'omitted', '1', 'extracted'), { recursive: true });
  writeFileSync(join(assetsRoot, 'packs', 'omitted', '1', 'extracted', 'new.txt'), 'library');
  writeFileSync(join(game, 'docs', 'token.md'), `ghp_${'x'.repeat(25)}\n`.repeat(55));
  writeFileSync(join(game, 'docs', 'mock.png'), Buffer.alloc(32 * 1024 + 1, 65));
  const blocklistFile = join(root, 'blocklist.txt');
  writeFileSync(blocklistFile, '');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args]);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  const { sha, request } = committedGitTree(repo, 'HEAD');
  const gate = new RealBoundaryGate({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot,
  });
  const published = await gate.evaluate({
    kind: 'release',
    gameId: 'g_alpha',
    repository: { owner: 'owner', name: 'repo', visibility: 'private' },
    sha,
    gamePath: 'games/alpha',
  });
  vi.stubEnv('GIT_DIR', join(root, 'unrelated-git-dir'));
  const local = await checkLocalBoundary({
    checkout: repo,
    ref: sha,
    gamePath: 'games/alpha',
    visibility: 'private',
    blocklistFile,
    profileNames: [],
    assetsRoot,
  });
  expect(local.verdict).toEqual(published);
  expect(local.verdict.reasons).toHaveLength(57);
  expect(local.verdict.reasons.map(({ detail }) => detail)).toEqual(
    expect.arrayContaining([
      'token-like string at line 1',
      expect.stringContaining('asset bytes are not in assets.lock.json'),
      expect.stringContaining('inventory mismatch'),
    ]),
  );
});

it('does not fetch a missing blob from a partial clone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'local-boundary-offline-'));
  roots.push(root);
  const source = join(root, 'source');
  const clone = join(root, 'clone');
  mkdirSync(join(source, 'games', 'alpha'), { recursive: true });
  writeFileSync(
    join(source, 'games', 'alpha', 'assets.lock.json'),
    `${JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] })}\n`,
  );
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args]);
  git('-C', source, 'init', '-q', '-b', 'main');
  git('-C', source, 'add', '-A');
  git('-C', source, 'commit', '-qm', 'fixture');
  git('-C', source, 'config', 'uploadpack.allowFilter', 'true');
  const blob = git('-C', source, 'rev-parse', 'HEAD:games/alpha/assets.lock.json').toString().trim();
  git('clone', '-q', '--filter=blob:none', '--no-checkout', `file://${source}`, clone);
  const blocklistFile = join(root, 'blocklist.txt');
  writeFileSync(blocklistFile, '');

  await expect(
    checkLocalBoundary({
      checkout: clone,
      ref: 'HEAD',
      gamePath: 'games/alpha',
      visibility: 'private',
      blocklistFile,
      profileNames: [],
    }),
  ).rejects.toThrow();
  expect(git('-C', clone, 'cat-file', 'blob', blob).toString()).toContain('"assets":[]');
});
