import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { AssetsLock } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { vendoredFailures } from '../src/commands/build/assets/vendored.js';
import { publishGrants, STAGED_FILE_GRANTS } from '../src/file-grants.js';
import { stagePublishAssets } from '../src/publish-assets.js';
import { writeHostGrants } from '../../../scripts/test/host-grant-file.js';
import { libraryHolding } from '../../../scripts/test/library-files.js';
import { commitInventory } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

/* #3660: the host can let named files of one private game past two checks. Everything in here is made up. */

const castle = { gameId: 'g_castle', slug: 'castle', repo: 'example/castle' };
const hero = 'made-up hero art';
const button = 'made-up button';
const street = '12 Example Street';
const files = { 'game/hero.txt': hero, 'game/button.txt': button, 'game/places.lua': `return { "${street}" }\n` };

const hash = (content: string) => createHash('sha256').update(content).digest('hex');
const grant = (path: keyof typeof files, allow: 'private-rights' | 'street-address' | 'library-copy') => ({
  path,
  sha256: hash(files[path]),
  allow,
});
const heroGrant = grant('game/hero.txt', 'private-rights');
const buttonGrant = grant('game/button.txt', 'library-copy');
const placesGrant = grant('game/places.lua', 'street-address');
const allGrants = [heroGrant, buttonGrant, placesGrant];

function gameLock(audience: 'private' | 'public' = 'private'): AssetsLock {
  const entry = (name: 'hero' | 'button', free: boolean) => ({
    id: `t3:castle/${name}`,
    path: `game/${name}.txt`,
    sha256: hash(files[`game/${name}.txt`]),
    source: 'vendored' as const,
    license: free ? 'CC0-1.0' : 'LicenseRef-Unstated',
    rights: {
      uses: ['in-game' as const],
      audience: free ? ('public' as const) : ('private' as const),
      redistribution: free ? ('free' as const) : ('none' as const),
      attribution: null,
    },
    credit: {
      pack: 'castle:fixture',
      title: name,
      licenseSource: 'Fixture',
      attribution: 'none',
      source: { label: 'fixture' },
    },
    added: '2026-12-15',
  });
  // A public lock cannot even list a file that forbids redistribution.
  const assets = [entry('button', true), ...(audience === 'private' ? [entry('hero', false)] : [])];
  return { version: 1, family: 'any', pov: 'side', audience, assets };
}

function writeGame(root: string, metadata: string, lock = gameLock()): string {
  const all = { ...files, [`${metadata}assets.lock.json`]: JSON.stringify(lock) };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const libraryWith = (card: 'free' | 'paid' = 'free') => libraryHolding(tempDir('grant-library-'), button, card);

/** A private game imported from its own repository, and a host that knows it. */
function importedGame() {
  const home = tempDir('grant-check-');
  const repo = join(home, 'repo');
  const env = join(home, '.config/ogm/env');
  mkdirSync(env, { recursive: true });
  const configure = (audience: 'private' | 'public') =>
    writeFileSync(join(env, 'api.env'), `OGM_INSTANCE_AUDIENCE=${audience}\nOGM_ASSETS_ROOT=${library}\n`);
  const library = libraryWith();
  configure('private');
  writeFileSync(join(env, 'ogm-commit.env'), `OGM_DATA_DIR=${home}\nOGM_ASSETS_ROOT=${library}\n`);
  writeFileSync(join(home, 'blocklist.txt'), '');
  const db = new DatabaseSync(join(home, 'ogm.sqlite3'));
  db.exec(`
    CREATE TABLE games (id TEXT, slug TEXT, github_path TEXT, github_owner TEXT, github_repo TEXT, repo_visibility TEXT, visibility TEXT);
    CREATE TABLE user (name TEXT, email TEXT);
    CREATE TABLE allowed_users (email TEXT, added_by TEXT);
    CREATE TABLE qa_users (email TEXT);
    INSERT INTO games VALUES ('g_castle', 'castle', '', 'Example', 'Castle', 'private', 'private');
  `);
  db.close();
  writeGame(repo, 'ogm/');
  writeFileSync(join(repo, 'ogm/gm.manifest.json'), '{}');
  writeFileSync(join(repo, 'ogm/pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n');
  writeFileSync(join(repo, 'ogm/package.json'), JSON.stringify({ scripts: { build: 'build', test: 'test' } }));
  git(repo, 'init', '-q');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/example/castle.git');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'fixture');
  return {
    home,
    configure,
    keepOnlyTheButton: () => {
      git(repo, 'rm', '-q', heroGrant.path, placesGrant.path);
      const lock = gameLock();
      writeFileSync(join(repo, 'ogm/assets.lock.json'), JSON.stringify({ ...lock, assets: lock.assets.slice(0, 1) }));
      git(repo, 'commit', '-qam', 'fixture');
    },
    register: (change: string) => {
      const registry = new DatabaseSync(join(home, 'ogm.sqlite3'));
      registry.exec(`UPDATE games SET ${change}`);
      registry.close();
    },
    check: async (visibility = 'private') => {
      const args = ['publish', 'castle', '--check', '--checkout', repo, '--repo-visibility', visibility];
      const { code, err } = await gm(args, { cwd: repo, home, env: { OGM_DATA_DIR: home } });
      expect(err.join('\n')).not.toContain(street);
      return { code, err: err.join('\n') };
    },
  };
}

describe('gm publish --check of a game with host file grants', () => {
  it('passes only while the host grants every file that needs it', async () => {
    const game = importedGame();
    const today = await game.check();
    expect(today.code).toBe(1);
    for (const refusal of ['rights do not allow redistribution', 'library asset', 'street address'])
      expect(today.err).toContain(refusal);
    expect(today.err).not.toContain('host grant');

    writeHostGrants(game.home, castle, allGrants);
    expect(await game.check()).toEqual({ code: 0, err: '' });

    for (const missing of allGrants) {
      writeHostGrants(
        game.home,
        castle,
        allGrants.filter((item) => item !== missing),
      );
      const refused = await game.check();
      expect(refused.code).toBe(1);
      expect(refused.err).toContain(missing.path);
      expect(refused.err).toContain(`; no ${missing.allow} host grant`);
    }
  });

  it.each<[string, string, (game: ReturnType<typeof importedGame>) => void]>([
    ['a listed game', 'private', (game) => game.register("visibility = 'listed'")],
    ['a public instance', 'private', (game) => game.configure('public')],
    ['a public repository', 'public', (game) => game.register("repo_visibility = 'public'")],
  ])('ignores the grants for %s', async (_name, visibility, open) => {
    const game = importedGame();
    open(game);
    const expectNoChange = async (refusal: string) => {
      const today = await game.check(visibility);
      expect(today).toMatchObject({ code: 1, err: expect.stringContaining(refusal) });
      const path = writeHostGrants(game.home, castle, allGrants);
      expect(await game.check(visibility)).toEqual(today);
      rmSync(path);
    };
    await expectNoChange('street address');
    // Without an address in the game, the check also prints what asset staging says.
    game.keepOnlyTheButton();
    await expectNoChange('cannot stage game assets: vendored file matches a library asset');
  });

  it('asks to try again when the host cannot read its grant file', async () => {
    const game = importedGame();
    writeHostGrants(game.home, castle, [{ ...heroGrant, allow: 'everything' }]);
    expect(await game.check()).toMatchObject({ code: 75, err: expect.stringContaining('standalone grant file') });
  });
});

describe('gm build assets inside gm publish', () => {
  const stage = async (game: string, grants?: typeof allGrants, library = libraryWith()) => {
    const staged = tempDir('grant-staged-');
    await stagePublishAssets(game, staged, library, null, 'private', undefined, undefined, undefined, grants);
    return staged;
  };
  const build = async (game: string, root: string, lock = gameLock()) =>
    (await vendoredFailures(game, root, lock, { stagedAssetsRoot: root })).map(({ message }) => message).join('\n');

  it.each([false, true])('accepts the granted files and no others (committed library list: %s)', async (committed) => {
    const library = libraryWith();
    const game = writeGame(tempDir('grant-build-'), '');
    if (committed) await commitInventory(game, library);
    await expect(stage(game, undefined, library)).rejects.toThrow('vendored file matches a library asset');
    await expect(stage(game, [heroGrant], library)).rejects.toThrow(
      'matches a library asset: game/button.txt; no library-copy host grant',
    );
    expect(await build(game, await stage(game, allGrants, library))).toBe('');
    expect(await build(game, await stage(game, [buttonGrant], library))).toBe(
      'repo files require free redistribution: game/hero.txt; no private-rights host grant',
    );
  });

  it('refuses other bytes at a granted path, whatever the lock says by then', async () => {
    const game = writeGame(tempDir('grant-swap-'), '');
    const staged = await stage(game, allGrants);
    writeFileSync(join(game, 'game/hero.txt'), 'other art');
    expect(await build(game, staged)).toContain('game/hero.txt; no private-rights host grant');
    const lock = gameLock();
    lock.assets[1]!.sha256 = hash('other art');
    expect(await build(game, staged, lock)).toContain('game/hero.txt; no private-rights host grant');
  });

  it('refuses a second copy at a path that the host did not grant', async () => {
    const lock = gameLock();
    // The game uses the pack of the copied file, so its inventory knows that file without the library.
    lock.assets[0]!.derived_from = ['t1:kenney-mini-dungeon/wall@2.0'];
    const game = writeGame(tempDir('grant-copy-'), '', lock);
    const library = libraryWith();
    await commitInventory(game, library);
    const staged = await stage(game, allGrants, library);
    writeFileSync(join(game, 'game/spare.txt'), button);
    lock.assets.push({ ...lock.assets[0]!, id: 't3:castle/spare', path: 'game/spare.txt' });
    const refusal =
      'game/spare.txt matches a library asset; reference it instead; no library-copy host grant for a file the library offers for free';
    expect(await build(game, staged, lock)).toBe(refusal);

    // Staging has the whole library, so it refuses the copy for a game that does not use the pack too.
    for (const asset of lock.assets) delete asset.derived_from;
    writeGame(game, '', lock);
    await commitInventory(game, library);
    await expect(stage(game, allGrants, library)).rejects.toThrow('vendored file matches a library asset');
  });

  it('refuses a copy of a file that the library does not give away', async () => {
    const game = writeGame(tempDir('grant-paid-'), '');
    await expect(stage(game, allGrants, libraryWith('paid'))).rejects.toThrow(
      'no library-copy host grant for a file the library offers for free',
    );
  });

  it('ignores the grants of a game whose lock does not say it is private', async () => {
    const game = writeGame(tempDir('grant-lock-'), '', gameLock('public'));
    await expect(stage(game, allGrants)).rejects.toThrow('vendored file matches a library asset');
  });

  it('trusts only the grants that publish staging wrote', async () => {
    const game = writeGame(tempDir('grant-forged-'), '');
    const library = libraryWith();
    for (const root of [game, library]) writeFileSync(join(root, STAGED_FILE_GRANTS), JSON.stringify(allGrants));
    expect(await build(game, library)).toContain('repo files require free redistribution');
    const outside = await vendoredFailures(game, game, gameLock(), {});
    expect(outside.map(({ message }) => message)).toContain('repo files require free redistribution');
  });
});

const gitListing =
  (...paths: string[]) =>
  () => ({ ok: true, out: paths.map((path) => `${path}\0`).join(''), err: '' });

it('does not record a build whose grants changed while the game was building', async () => {
  const home = tempDir('grant-record-');
  const host = { listed: false, instanceAudience: 'private', repoVisibility: 'private' } as const;
  const facts = { ...castle, ...host, repo: { owner: 'Example', name: 'Castle' }, checkout: home };
  const read = () =>
    publishGrants(true, home, facts, { OGM_DATA_DIR: home }, home, () => 'https://github.com/example/castle.git');
  expect((await read()).record(home, gitListing())).toEqual({ hostFileGrants: false });
  writeHostGrants(home, castle, allGrants);
  const before = await read();
  expect(before.record(home, gitListing())).toEqual({ hostFileGrants: true });
  writeHostGrants(home, castle, [heroGrant]);
  expect(() => before.record(home, gitListing())).toThrow('the host file grants changed while the game was building');
  expect((await publishGrants(false, home, facts, {}, home, () => '')).record(home, gitListing())).toEqual({});
});

it('never records a build as free of granted files while its source holds a street address', async () => {
  const home = tempDir('grant-street-');
  const facts = {
    ...castle,
    listed: false,
    instanceAudience: 'private' as const,
    repoVisibility: 'private' as const,
    repo: { owner: 'Example', name: 'Castle' },
    checkout: home,
  };
  const { record } = await publishGrants(true, home, facts, {}, home, () => '');
  writeFileSync(join(home, 'places.lua'), files['game/places.lua']);
  writeFileSync(join(home, 'main.lua'), 'return 12\n');
  writeFileSync(join(home, 'art.bin'), `\0${street}`);
  expect(record(home, gitListing('main.lua', 'art.bin'))).toEqual({ hostFileGrants: false });
  expect(record(home, gitListing('main.lua', 'places.lua'))).toEqual({});
});
