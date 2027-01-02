import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  buildIndex,
  createLibraryInventory,
  isStale,
  loadIndex,
  provenanceRecordDigest,
  publishIndexSet,
} from '@ogm/asset-cards';
import { BoundaryVerdict } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { KIT_ASSET, addKitPack } from '../../../scripts/test/kit-pack.js';
import { RealBoundaryGate } from '../../../services/commit/src/publish-gate/gate.js';
import { contextWith } from '../../../services/commit/test/helpers.js';
import { committedGitTree } from '../../../services/commit/test/publish-gate/git-tree-fixture.js';
import { gm, library as cardLibrary, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';
import { compatibilityBlocked, hostIndependent } from './publish-open-games-fixture.js';

function fixture(slug: string, repository = 'its-everdred/open-games') {
  const root = tempDir('asset-rights-');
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
  'refuses the same rights findings as hosted publication for Open Games %s',
  async (slug) => {
    const subject = fixture(slug);
    subject.commit();
    const result = await subject.check(['--json']);
    const verdict = BoundaryVerdict.parse(JSON.parse(result.out[0]!));
    expect(result.code).toBe(1);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ code: 'rights', detail: 'asset inventory manifest is missing' }),
    );
    expect(result.err).toEqual([]);
    const human = await subject.check();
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

    writeFileSync(join(subject.game, 'secret.txt'), `ghp_${'x'.repeat(25)}\n`);
    subject.commit();
    const mixed = await subject.check(['--json']);
    expect(mixed.code).toBe(1);
    expect(BoundaryVerdict.parse(JSON.parse(mixed.out[0]!)).reasons).toContainEqual(
      expect.objectContaining({ code: 'secret' }),
    );
  },
);

it.each(['the whole set', 'the card index alone'])('leaves every index file as it was: %s', async (saved) => {
  const subject = fixture('blobs');
  const library = cardLibrary();
  addKitPack(library);
  if (saved === 'the whole set') await publishIndexSet(library, await buildIndex(library), Date.now());
  else await loadIndex(library);
  const card = join(library, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
  writeFileSync(card, JSON.stringify({ ...JSON.parse(readFileSync(card, 'utf8')), title: 'Another orc' }));
  expect(await isStale(library)).toBe(true);
  writeFileSync(join(subject.game, 'assets.inventory.json'), await createLibraryInventory(library, []));
  writeFileSync(join(subject.envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${subject.data}\nOGM_ASSETS_ROOT=${library}\n`);
  subject.commit();
  const index = join(library, 'index');
  const files = () =>
    (readdirSync(index, { recursive: true }) as string[]).sort().map((name) => {
      const { ino, size, mtimeMs, ctimeMs } = statSync(join(index, name));
      return { name, ino, size, mtimeMs, ctimeMs };
    });
  const before = files();

  const result = await subject.check(['--json'], { OGM_ASSETS_ROOT: library });
  // This refusal comes after the lookup of the lock's cards, so the check did read the stale library.
  expect(result.out.join('\n')).toContain('missing-license-metadata');
  expect(files()).toEqual(before);
});

it.each(['blobs', 'restorebound'])('still refuses hosted publication of %s on an inventory mismatch', async (slug) => {
  const subject = fixture(slug);
  const library = join(subject.root, 'library');
  const used = addKitPack(library);
  const inventory = await createLibraryInventory(library, [], { assetIds: [KIT_ASSET] });
  writeFileSync(join(subject.game, 'assets.inventory.json'), inventory);
  subject.commit();
  writeFileSync(used, 'changed!');
  writeFileSync(join(subject.envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${subject.data}\nOGM_ASSETS_ROOT=${library}\n`);

  const result = await subject.check(['--json'], { OGM_ASSETS_ROOT: library });
  expect(result.code, result.err.join('\n')).toBe(1);
  expect(BoundaryVerdict.parse(JSON.parse(result.out[0]!)).reasons).toContainEqual(
    expect.objectContaining({ code: 'rights', detail: 'asset inventory mismatch with the host library' }),
  );
  expect(result.err).toEqual([]);

  const { sha, request } = committedGitTree(subject.repo, 'HEAD', 'games/');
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
  'refuses an ungranted agent-made asset in %s at publish and the hosted gate',
  async (slug) => {
    const subject = fixture(slug);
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
    writeFileSync(join(subject.game, 'art', 'token.png'), bytes);
    const lock = JSON.parse(readFileSync(join(subject.game, 'assets.lock.json'), 'utf8'));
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
    writeFileSync(join(subject.game, 'assets.lock.json'), JSON.stringify(lock));
    rmSync(join(subject.game, 'art', 'asset.txt'));
    subject.commit();
    const ungranted = expect.objectContaining({
      code: 'rights',
      detail: expect.stringContaining(`t3:${slug}/art/token: rights grants are unavailable on this host`),
    });

    const result = await subject.check(['--json']);
    expect(result.code).toBe(1);
    const verdict = BoundaryVerdict.parse(JSON.parse(result.out[0]!));
    expect(verdict.reasons).toContainEqual(ungranted);
    // Publish staging reads the committed snapshot under the game folder, so it looks up this game's grants.
    expect(verdict.reasons).toContainEqual(
      expect.objectContaining({ detail: expect.stringContaining(`provenance-grants/${slug}.json`) }),
    );
    const { sha, request } = committedGitTree(subject.repo, 'HEAD', 'games/');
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

// Core CI has no host library, so it must refuse these from the committed game alone (open-games#1961).
it.each(
  ['blobs', 'restorebound'].flatMap((slug) => [
    { slug, mutation: 'unresolved derivative', detail: 'source rights cannot be verified for t3:game/art/unknown' },
    { slug, mutation: 'unregistered file', detail: 'asset bytes are not in assets.lock.json' },
  ]),
)('fails Open Games CI for $slug with an $mutation', async ({ slug, mutation, detail }) => {
  const subject = fixture(slug);
  const releaseVerdict = async () => {
    subject.commit();
    const { sha, request } = committedGitTree(subject.repo, 'HEAD', 'games/');
    const gate = new RealBoundaryGate({
      app: contextWith(request).app,
      api: { activeRepositories: async () => [], piiTerms: async () => [] },
      blocklist: { load: async () => new Set() },
    });
    const release = await gate.evaluate({
      kind: 'release',
      gameId: slug,
      repository: { owner: 'its-everdred', name: 'open-games', visibility: 'private' },
      sha,
      gamePath: `games/${slug}`,
    });
    return hostIndependent(release);
  };
  const clean = await releaseVerdict();
  expect(clean).toEqual({ allowed: true, reasons: [] });

  if (mutation === 'unregistered file') {
    mkdirSync(join(subject.game, 'assets'));
    writeFileSync(join(subject.game, 'assets', 'extra.png'), 'unregistered');
  } else {
    const path = join(subject.game, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8'));
    lock.assets[0].derived_from = ['t3:game/art/unknown'];
    writeFileSync(path, JSON.stringify(lock));
  }
  const release = await releaseVerdict();
  expect(release.reasons).toContainEqual(expect.objectContaining({ detail: expect.stringContaining(detail) }));
  // The source half passes here so only the rights finding can fail CI.
  expect(compatibilityBlocked({ allowed: true, reasons: [] }, clean)).toBe(false);
  expect(compatibilityBlocked({ allowed: true, reasons: [] }, release)).toBe(true);
});
