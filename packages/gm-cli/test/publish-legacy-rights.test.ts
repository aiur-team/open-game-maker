import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createLibraryInventory, provenanceRecordDigest } from '@ogm/asset-cards';
import { BoundaryVerdict } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { RealBoundaryGate } from '../../../services/commit/src/publish-gate/gate.js';
import { contextWith } from '../../../services/commit/test/helpers.js';
import { committedGitTree } from '../../../services/commit/test/publish-gate/git-tree-fixture.js';
import { legacyPublishRightsIssue } from '../src/legacy-publish-rights.js';
import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

function fixture(slug: string, repository = 'its-everdred/open-games') {
  const root = tempDir('legacy-rights-');
  const repo = join(root, 'repo');
  const game = join(repo, 'games', slug);
  const data = join(root, 'data');
  const envDir = join(root, '.config', 'ogm', 'env');
  mkdirSync(join(game, 'art'), { recursive: true });
  mkdirSync(data);
  mkdirSync(envDir, { recursive: true });
  const bytes = 'synthetic game-owned asset';
  writeFileSync(join(game, 'art', 'asset.txt'), bytes);
  writeFileSync(
    join(game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:game/art/asset',
          path: 'art/asset.txt',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          source: 'vendored',
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          added: '2026-12-15',
        },
      ],
    }),
  );
  writeFileSync(join(envDir, 'api.env'), `OGM_INSTANCE_REPO=${repository}\n`);
  writeFileSync(join(envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${data}\n`);
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'build', test: 'test' } }));
  writeFileSync(join(data, 'blocklist.txt'), '');
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec(`
    CREATE TABLE games (id TEXT, slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT, visibility TEXT DEFAULT 'private');
    CREATE TABLE user (name TEXT, email TEXT);
    CREATE TABLE allowed_users (email TEXT PRIMARY KEY, added_by TEXT);
    CREATE TABLE qa_users (email TEXT PRIMARY KEY);
  `);
  db.prepare(
    "INSERT INTO games (id, slug, github_path, github_owner, github_repo, repo_visibility) VALUES (?, ?, ?, NULL, NULL, 'private')",
  ).run(`g_${slug}`, slug, `games/${slug}`);
  db.close();
  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', `https://github.com/${repository}.git`);
  const commit = () => {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'fixture');
  };
  const check = (args: string[] = [], env: Record<string, string> = {}) =>
    gm(['publish', slug, '--check', '--checkout', repo, '--repo-visibility', 'private', ...args], {
      cwd: repo,
      home: root,
      env: { OGM_DATA_DIR: data, ...env },
    });
  return { root, repo, game, data, envDir, commit, check };
}

it.each(['blobs', 'restorebound'])(
  'refuses the same legacy rights findings as hosted publication for Open Games %s',
  async (slug) => {
    const legacy = fixture(slug);
    legacy.commit();
    const result = await legacy.check(['--json']);
    const verdict = BoundaryVerdict.parse(JSON.parse(result.out[0]!));
    expect(result.code).toBe(1);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ code: 'rights', detail: 'asset inventory manifest is missing' }),
    );
    expect(result.err).toEqual([]);
    const human = await legacy.check();
    expect(human.code).toBe(1);
    expect(human.err.join('\n')).toContain('asset inventory manifest is missing');

    const other = fixture('other');
    other.commit();
    const refused = await other.check(['--json']);
    expect(refused.code).toBe(1);
    expect(BoundaryVerdict.parse(JSON.parse(refused.out[0]!)).reasons).toContainEqual(
      expect.objectContaining({ code: 'rights', detail: 'asset inventory manifest is missing' }),
    );

    const namesake = fixture(slug, 'other-owner/other-repo');
    namesake.commit();
    expect((await namesake.check()).code).toBe(1);

    writeFileSync(join(legacy.game, 'secret.txt'), `ghp_${'x'.repeat(25)}\n`);
    legacy.commit();
    const mixed = await legacy.check(['--json']);
    expect(mixed.code).toBe(1);
    expect(BoundaryVerdict.parse(JSON.parse(mixed.out[0]!)).reasons).toContainEqual(
      expect.objectContaining({ code: 'secret' }),
    );
  },
);

it.each(['blobs', 'restorebound'])('still refuses hosted publication of %s on an inventory mismatch', async (slug) => {
  const legacy = fixture(slug);
  const library = join(legacy.root, 'library');
  mkdirSync(library);
  writeFileSync(join(library, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  writeFileSync(join(legacy.game, 'assets.inventory.json'), await createLibraryInventory(library, []));
  legacy.commit();
  const added = join(library, 'packs', 'uncarded', '1', 'extracted');
  mkdirSync(added, { recursive: true });
  writeFileSync(join(added, 'pack.json'), 'changed library');
  writeFileSync(join(legacy.envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${legacy.data}\nOGM_ASSETS_ROOT=${library}\n`);

  const result = await legacy.check(['--json'], { OGM_ASSETS_ROOT: library });
  expect(result.code, result.err.join('\n')).toBe(1);
  expect(BoundaryVerdict.parse(JSON.parse(result.out[0]!)).reasons).toContainEqual(
    expect.objectContaining({ code: 'rights', detail: 'asset inventory mismatch with the host library' }),
  );
  expect(result.err).toEqual([]);

  const { sha, request } = committedGitTree(legacy.repo, 'HEAD', 'games/');
  const gate = new RealBoundaryGate({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set() },
    assetsRoot: library,
  });
  const verdict = await gate.evaluate({
    kind: 'release',
    gameId: slug,
    repository: { owner: 'its-everdred', name: 'open-games', visibility: 'private' },
    sha,
    gamePath: `games/${slug}`,
  });
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons).toContainEqual(
    expect.objectContaining({ code: 'rights', detail: 'asset inventory mismatch with the host library' }),
  );
});

it.each(['blobs', 'restorebound'])(
  'reports an ungranted agent-made asset in %s as a legacy rights finding, but publish and the hosted gate refuse it',
  async (slug) => {
    const legacy = fixture(slug);
    const bytes = 'agent-made token';
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const receipt = {
      schema: 'ogm.asset-provenance/1' as const,
      kind: 'generated' as const,
      producer: { type: 'skill' as const, name: 'gm-image-mock' },
      ai_generated: true,
      prompt: { status: 'unavailable' as const },
      output: { kind: 'ui' as const, path: 'art/token.png', sha256 },
      inputs: [],
      lineage: 'complete' as const,
    };
    writeFileSync(join(legacy.game, 'art', 'token.png'), bytes);
    const lock = JSON.parse(readFileSync(join(legacy.game, 'assets.lock.json'), 'utf8'));
    lock.assets = [
      {
        ...lock.assets[0],
        id: `t3:${slug}/art/token`,
        path: 'art/token.png',
        sha256,
        license: 'MIT',
        provenance: { receipt, digest: provenanceRecordDigest(receipt), license_source: 'default', status: 'asserted' },
      },
    ];
    writeFileSync(join(legacy.game, 'assets.lock.json'), JSON.stringify(lock));
    rmSync(join(legacy.game, 'art', 'asset.txt'));
    legacy.commit();
    const ungranted = expect.objectContaining({
      code: 'rights',
      detail: expect.stringContaining(`t3:${slug}/art/token: rights grants are unavailable on this host`),
    });

    const result = await legacy.check(['--json']);
    expect(result.code).toBe(1);
    const verdict = BoundaryVerdict.parse(JSON.parse(result.out[0]!));
    expect(verdict.reasons).toContainEqual(ungranted);
    // Publish staging reads the committed snapshot under the game folder, so it looks up this game's grants.
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining(`provenance-grants/${slug}.json`) }),
    );
    // Compatibility CI reports the rights-only finding against the migration issue instead of failing.
    expect(legacyPublishRightsIssue('its-everdred/open-games', slug, `games/${slug}`, verdict)).toBe(
      'https://github.com/its-everdred/open-games/issues/1961',
    );

    const { sha, request } = committedGitTree(legacy.repo, 'HEAD', 'games/');
    const gate = new RealBoundaryGate({
      app: contextWith(request).app,
      api: { activeRepositories: async () => [], piiTerms: async () => [] },
      blocklist: { load: async () => new Set() },
    });
    const hosted = await gate.evaluate({
      kind: 'release',
      gameId: slug,
      repository: { owner: 'its-everdred', name: 'open-games', visibility: 'private' },
      sha,
      gamePath: `games/${slug}`,
    });
    expect(hosted.allowed).toBe(false);
    expect(hosted.reasons).toContainEqual(ungranted);
  },
);
