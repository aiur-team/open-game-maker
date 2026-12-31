import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createHash } from 'node:crypto';

import { createLibraryInventory } from '@ogm/asset-cards';
import { expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

function fixture(standalone = false) {
  const root = tempDir('publish-check-regression-');
  const repo = join(root, 'repo');
  const game = standalone ? repo : join(repo, 'games', 'blobs');
  const data = join(root, 'data');
  const envDir = join(root, 'env');
  const blobs = join(root, 'blobs');
  for (const dir of [game, data, envDir, blobs]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(game, 'package.json'), JSON.stringify({ scripts: { build: 'build', test: 'test' } }));
  writeFileSync(join(envDir, 'api.env'), `OGM_INSTANCE_REPO=owner/games\nOGM_BLOB_ROOT=${blobs}\n`);
  writeFileSync(join(envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${data}\n`);
  writeFileSync(join(data, 'blocklist.txt'), '');
  const db = new DatabaseSync(join(data, 'ogm.sqlite3'));
  db.exec(`
    CREATE TABLE games (id TEXT, slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT, visibility TEXT);
    CREATE TABLE user (name TEXT, email TEXT);
    CREATE TABLE allowed_users (email TEXT PRIMARY KEY, added_by TEXT);
    CREATE TABLE qa_users (email TEXT PRIMARY KEY);
  `);
  db.prepare('INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'g_blobs',
    'blobs',
    standalone ? '' : 'games/blobs',
    standalone ? 'owner' : null,
    standalone ? 'games' : null,
    'private',
    'private',
  );
  db.close();
  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/owner/games.git');
  const commit = () => {
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'fixture');
  };
  const check = () =>
    gm(['publish', 'blobs', '--check', '--checkout', repo, '--repo-visibility', 'private'], {
      cwd: repo,
      home: root,
      env: { OGM_DATA_DIR: data, OGM_ENV_DIR: envDir },
    });
  return { root, repo, game, data, envDir, blobs, commit, check };
}

it('reads the commit service settings from commit.env when the host has no ogm-commit.env', async () => {
  const f = fixture();
  f.commit();
  const [first, second] = ['ogm-commit.env', 'commit.env'].map((name) => join(f.envDir, name)) as [string, string];
  const verdict = await f.check();
  expect(verdict.code).toBe(1);
  renameSync(first, second);
  expect(await f.check()).toEqual(verdict);
  writeFileSync(first, 'OGM_DATA_DIR=\n');
  const unset = await f.check();
  expect(unset.code).toBe(75);
  expect(unset.err.join('\n')).toContain(`set OGM_DATA_DIR or OGM_BLOCKLIST_FILE in ${first}`);
});

it('says where a missing blocklist belongs and how to write it', async () => {
  const f = fixture();
  f.commit();
  const file = join(f.data, 'blocklist.txt');
  rmSync(file);
  const result = await f.check();
  expect(result.code).toBe(75);
  expect(result.err).toEqual([
    `blocklist unavailable: ${file} does not exist. Write it with \`OGM_BLOCKLIST_FILE=${file} gm packs blocklist\`, or set OGM_BLOCKLIST_FILE in ${join(f.envDir, 'ogm-commit.env')} to an existing list.`,
  ]);
});

it('refuses a committed asset whose host blob is missing, with the publish staging message', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'iso',
      assets: [
        {
          id: 't3:blobs/audio',
          sha256: 'a'.repeat(64),
          path: 'audio/example.ogg',
          source: 'blob',
          license: 'LicenseRef-made-by-agent',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'created for this game',
            attribution: 'none',
            source: { label: 'fixture' },
          },
          added: '2026-12-06',
        },
      ],
    }),
  );
  f.commit();
  writeFileSync(join(f.envDir, 'api.env'), 'OGM_INSTANCE_REPO=owner/games\n');
  const unavailable = await f.check();
  expect(unavailable.code).toBe(75);
  expect(unavailable.err.join('\n')).toContain('host blob store is unavailable');
  writeFileSync(join(f.envDir, 'api.env'), 'OGM_INSTANCE_REPO=owner/games\nOGM_BLOB_ROOT=~/blobs\n');
  vi.stubEnv('HOME', f.root);
  const result = await f.check().finally(() => vi.unstubAllEnvs());
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('audio/example.ogg is missing from the blob source');
});

it('checks standalone blob pins using only the registered game’s host grants', async () => {
  const f = fixture(true);
  const bytes = 'synthetic standalone fixture audio';
  const hash = createHash('sha256').update(bytes).digest('hex');
  const rights = { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null };
  const license = 'CC0-1.0';
  const blobDir = join(f.blobs, 'blobs', 'sha256');
  mkdirSync(blobDir, { recursive: true });
  writeFileSync(join(blobDir, hash), bytes);
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:blobs/audio',
          sha256: hash,
          path: 'audio/example.ogg',
          source: 'blob',
          license,
          rights,
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'synthetic fixture',
            attribution: 'none',
            source: { label: 'fixture' },
          },
          added: '2026-12-06',
        },
      ],
    }),
  );
  f.commit();
  writeFileSync(join(f.envDir, 'api.env'), `OGM_INSTANCE_REPO=owner/other-repo\nOGM_BLOB_ROOT=${f.blobs}\n`);
  const denied = await f.check();
  expect(denied.code).toBe(1);
  expect(denied.err.join('\n')).toContain('has no trusted per-game authorization');

  const grantDir = join(f.root, '.config/ogm/blob-grants', createHash('sha256').update('owner/games').digest('hex'));
  mkdirSync(grantDir, { recursive: true, mode: 0o700 });
  const document = {
    version: 1,
    gameId: 'g_blobs',
    slug: 'blobs',
    repo: 'owner/games',
    blobs: [{ sha256: hash, license, rights }],
  };
  const saveGrant = (grant: object) =>
    writeFileSync(join(grantDir, 'g_blobs.json'), JSON.stringify(grant), { mode: 0o600 });
  saveGrant(document);
  expect(await f.check()).toMatchObject({ code: 0, err: [] });

  saveGrant({ ...document, blobs: [{ ...document.blobs[0], license: 'different' }] });
  expect(await f.check()).toMatchObject({ code: 1 });
  saveGrant({ ...document, gameId: 'g_another_game' });
  expect(await f.check()).toMatchObject({ code: 75 });
  saveGrant(document);
  rmSync(join(blobDir, hash));
  const missing = await f.check();
  expect(missing.code).toBe(1);
  expect(missing.err.join('\n')).toContain('audio/example.ogg is missing from the blob source');
});

it('does not echo secret-like asset references from CSS in the refusal', async () => {
  const f = fixture();
  const secret = `ghp_${'x'.repeat(25)}`;
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', 'style.css'), `.item { content: "t3:blobs/${secret}"; }\n`);
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).not.toContain(secret);
  expect(result.err.join('\n')).toContain('asset references: sensitive details withheld');
});

it('refuses a committed file where the source directory should be', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  writeFileSync(join(f.game, 'src'), 'not a directory');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('src: publish source must be a directory');
});

it('refuses a commit that no longer contains the registered game folder', async () => {
  const f = fixture();
  rmSync(join(f.game, 'package.json'));
  writeFileSync(join(f.repo, 'README.md'), 'another game');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('release commit does not contain the game folder');
});

it.each([
  [{ scripts: { build: 'build' } }, 'has no game test script'],
  [{ scripts: { test: 'test' } }, 'has no build script'],
])('refuses committed package metadata missing a publish script', async (pkg, message) => {
  const f = fixture();
  writeFileSync(join(f.game, 'package.json'), JSON.stringify(pkg));
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain(message);
});

it('refuses a committed game without package.json', async () => {
  const f = fixture();
  rmSync(join(f.game, 'package.json'));
  writeFileSync(join(f.game, 'readme.txt'), 'remaining game content');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('package.json');
});

it('refuses test options that publish does not allow', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  writeFileSync(
    join(f.game, 'package.json'),
    JSON.stringify({ scripts: { build: 'build', test: 'gm test --serve dist' } }),
  );
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('gm test must use the default dist directory and simple arguments');
});

it('refuses checkout filters without running them', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', 'main.ts'), 'export {};\n');
  writeFileSync(join(f.game, '.gitattributes'), 'src/*.ts filter=unsafe\n');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('checkout attribute filter changes committed source');
});

it('refuses a filter named unset rather than treating it as a disabled filter', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', 'main.ts'), 'export {};\n');
  writeFileSync(join(f.game, '.gitattributes'), 'src/*.ts filter=unset\n');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('checkout attribute filter changes committed source');
});

it('refuses a checkout configured to convert line endings', async () => {
  const f = fixture();
  git(f.repo, 'config', 'core.autocrlf', 'true');
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('Git checkout configuration changes committed source');
});

it('fails closed on non-UTF-8 committed paths', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  const prefix = Buffer.from(`${f.game}/src/`);
  writeFileSync(
    Buffer.concat([prefix, Buffer.from([0x80]), Buffer.from('.ts')]),
    'export const image = "t3:blobs/missing";\n',
  );
  writeFileSync(Buffer.concat([prefix, Buffer.from([0x81]), Buffer.from('.ts')]), 'export {};\n');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('committed source paths must be valid UTF-8');
});

it('refuses a directory where a standalone build recipe is expected', async () => {
  const f = fixture(true);
  writeFileSync(join(f.repo, 'package.json'), JSON.stringify({ scripts: { build: 'build', test: 'test' } }));
  mkdirSync(join(f.repo, '.ogm-build.json'));
  writeFileSync(join(f.repo, '.ogm-build.json', 'entry'), 'not a recipe');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('.ogm-build.json: publish metadata must be a regular file');
});

it('ignores standalone-only metadata links in a monorepo game', async () => {
  const f = fixture();
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  symlinkSync('package.json', join(f.game, 'package-lock.json'));
  f.commit();
  expect(await f.check()).toMatchObject({ code: 0, err: [] });
});

it('refuses an npm fork using gm test without a test build script', async () => {
  const f = fixture(true);
  writeFileSync(join(f.repo, 'package.json'), JSON.stringify({ scripts: { build: 'build', test: 'gm test' } }));
  writeFileSync(join(f.repo, '.ogm-build.json'), JSON.stringify({ version: 1, packageManager: 'npm' }));
  writeFileSync(join(f.repo, 'package-lock.json'), '{}');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('an npm fork using gm test needs an ogm:test-build script');
});

it('accepts normalized vendored asset and companion paths', async () => {
  const f = fixture();
  const library = join(f.root, 'library');
  mkdirSync(library);
  writeFileSync(join(library, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  writeFileSync(join(f.envDir, 'ogm-commit.env'), `OGM_DATA_DIR=${f.data}\nOGM_ASSETS_ROOT=${library}\n`);
  writeFileSync(join(f.envDir, 'api.env'), `OGM_INSTANCE_REPO=owner/games\nOGM_ASSETS_ROOT=${library}\n`);
  writeFileSync(join(f.game, 'assets.inventory.json'), await createLibraryInventory(library, []));
  mkdirSync(join(f.game, 'art'));
  const primary = 'fixture art';
  const companion = 'fixture companion';
  const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(f.game, 'art', 'asset.txt'), primary);
  writeFileSync(join(f.game, 'art', 'extra.txt'), companion);
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'iso',
      assets: [
        {
          id: 't3:blobs/art/asset',
          path: './art/asset.txt',
          sha256: hash(primary),
          source: 'vendored',
          files: [{ path: './art/extra.txt', sha256: hash(companion) }],
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'CC0-1.0',
            attribution: 'none',
            source: { label: 'fixture' },
          },
          added: '2026-12-06',
        },
      ],
    }),
  );
  f.commit();
  const before = readdirSync(library).sort();
  expect(await f.check()).toMatchObject({ code: 0, err: [] });
  expect(readdirSync(library).sort()).toEqual(before);
});

it('does not disclose high-entropy file names containing a data prefix', async () => {
  const f = fixture();
  const privateValue = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', `data:${privateValue}.ts`), 'export const image = "t3:blobs/missing";\n');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).not.toContain(privateValue);
  expect(result.err.join('\n')).toContain('asset references: sensitive details withheld');
});

it('redacts high-entropy identifiers even in tier-one asset references', async () => {
  const f = fixture();
  const privateValue = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', 'style.css'), `.item { content: "t1:fixture/${privateValue}@v1"; }\n`);
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).not.toContain(privateValue);
  expect(result.err.join('\n')).toContain('asset references: sensitive details withheld');
});

it('redacts low-entropy credentials embedded in source filenames', async () => {
  const f = fixture();
  const secret = `${'x'.repeat(8)}.${'y'.repeat(8)}.${'z'.repeat(8)}`;
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', `GITHUB_TOKEN=${secret}.ts`), 'export const image = "t3:blobs/missing";\n');
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).not.toContain(secret);
});

it('does not disclose sensitive filenames in hosted findings', async () => {
  const f = fixture();
  const secret = `ghp_${'x'.repeat(25)}`;
  writeFileSync(
    join(f.game, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'any', pov: 'iso', assets: [] }),
  );
  mkdirSync(join(f.game, 'src'));
  writeFileSync(join(f.game, 'src', `${secret}.ts`), `export const token = "${secret}";\n`);
  f.commit();
  const result = await f.check();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).not.toContain(secret);
  expect(result.err.join('\n')).toContain('[sensitive path withheld]: token-like string');
});
