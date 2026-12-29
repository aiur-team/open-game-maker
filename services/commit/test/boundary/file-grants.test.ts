import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { createLibraryInventory } from '@ogm/asset-cards';
import { hostFileGrants } from '@ogm/asset-cards/host-grants';
import { describe, expect, it } from 'vitest';

import { BoundaryChecker } from '../../src/boundary/checker.js';
import { checkLocalBoundary } from '../../src/boundary/local.js';
import { groupActiveRepositories } from '../../src/boundary/poller.js';
import { piiRule } from '../../src/boundary/rules/pii.js';
import type { BoundaryInput } from '../../src/boundary/types.js';
import type { GateInput } from '../../src/gate.js';
import { release } from '../../src/ops/release.js';
import { restoreGame } from '../../src/ops/restore-game.js';
import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import type { GitHubRequest } from '../../src/types.js';
import { writeHostGrants } from '../../../../scripts/test/host-grant-file.js';
import { libraryHolding } from '../../../../scripts/test/library-files.js';
import { testTempDir } from '../../../../scripts/test/temp-directories.js';
import { contextWith } from '../helpers.js';
import { committedGitTree, committedPullRequest, readGit } from '../publish-gate/git-tree-fixture.js';

/* #3660: the host can let named files of one private game past two checks. Everything in here is made up. */

const castle = { gameId: 'g_castle', slug: 'castle', repo: 'example/castle' };
const hero = 'made-up hero art';
const button = 'made-up button';
const street = '12 Example Street';
const places = `return { "${street}" }\n`;

const hash = (content: string) => createHash('sha256').update(content).digest('hex');
const grant = (path: string, content: string, allow: string) => ({ path, sha256: hash(content), allow });
const heroGrant = grant('game/hero.txt', hero, 'private-rights');
const buttonGrant = grant('game/button.txt', button, 'library-copy');
const placesGrant = grant('game/places.lua', places, 'street-address');
const allGrants = [heroGrant, buttonGrant, placesGrant];
const granted = { allowed: true, text: expect.any(String) };

function entry(path: string, content: string, redistribution: 'free' | 'none', id = `t3:castle/${path}`) {
  const free = redistribution === 'free';
  return {
    id,
    path,
    sha256: hash(content),
    source: 'vendored',
    license: free ? 'CC0-1.0' : 'LicenseRef-Unstated',
    rights: { uses: ['in-game'], audience: free ? 'public' : 'private', redistribution, attribution: null },
    added: '2026-12-15',
  };
}
const heroEntry = entry('game/hero.txt', hero, 'none');
const buttonEntry = entry('game/button.txt', button, 'free');
const libraryId = 't1:kenney-mini-dungeon/wall@2.0';
const buttonReference = { ...buttonEntry, id: libraryId, source: 'library' };

type Host = { visibility?: 'private' | 'public'; hostFileGrants?: true | undefined };

function gameRepository(metadata: string) {
  const checkout = testTempDir('grant-game-');
  const git = (...args: string[]) =>
    readGit(checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args)
      .toString()
      .trim();
  git('init', '-q');
  return {
    checkout,
    lock: (assets: { id: string }[], audience: string | null = 'private') => ({
      [`${metadata}assets.lock.json`]: JSON.stringify({
        version: 1,
        family: 'any',
        pov: 'side',
        ...(audience === null ? {} : { audience }),
        assets: [...assets].sort((a, b) => (a.id < b.id ? -1 : 1)),
      }),
    }),
    commit: (changes: Record<string, string>) => {
      for (const [path, content] of Object.entries(changes)) {
        mkdirSync(dirname(join(checkout, path)), { recursive: true });
        writeFileSync(join(checkout, path), content);
      }
      git('add', '-A');
      git('commit', '-qm', 'fixture');
      return git('rev-parse', 'HEAD');
    },
  };
}

/** A private game imported from its own repository. Its first commit is empty, its second adds the three files. */
async function importedGame({
  metadata = 'ogm/',
  folder = '',
  card = 'free' as 'free' | 'paid',
  blocked = [] as string[],
} = {}) {
  const game = gameRepository(folder + metadata);
  const { checkout, commit, lock } = game;
  const library = libraryHolding(testTempDir('grant-library-'), button, card);
  const home = testTempDir('grant-home-');
  const blocklistFile = join(home, 'blocklist.txt');
  writeFileSync(blocklistFile, '');
  const base = commit({
    [`${folder}game/main.lua`]: 'return {}\n',
    [`${folder}${metadata}gm.manifest.json`]: '{}\n',
    [`${folder}${metadata}assets.inventory.json`]: await createLibraryInventory(library, [], { assetIds: [libraryId] }),
    ...lock([]),
  });
  const files = { 'game/hero.txt': hero, 'game/button.txt': button, 'game/places.lua': places };
  const added = Object.entries(files).map(([path, content]) => [folder + path, content]);
  commit({ ...Object.fromEntries(added), ...lock([heroEntry, buttonEntry]) });

  const services = (request: GitHubRequest) => ({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => ['Ada Example'] },
    blocklist: { load: async () => new Set(blocked) },
    assetsRoot: library,
    grantsHome: home,
  });
  const host = ({ visibility = 'private' }: Host) => ({ owner: 'Example', name: 'Castle', visibility });
  const flagged = (given: Host) => ('hostFileGrants' in given ? given.hostFileGrants : true);
  const gamePath = folder.replace(/\/$/u, '');
  const releaseCheck = async (given: Host = {}, kind: GateInput['kind'] = 'release') => {
    const { sha, request } = committedGitTree(checkout, 'HEAD');
    const verdict = await new RealBoundaryGate(services(request)).evaluate({
      kind,
      gameId: castle.gameId,
      repository: { ...host(given), slug: castle.slug },
      sha,
      gamePath,
      hostFileGrants: flagged(given),
    });
    return { allowed: verdict.allowed, text: JSON.stringify(verdict.reasons) };
  };
  const pullCheck = async (given: Host = {}, from = base) => {
    const { headSha, request, calls } = committedPullRequest(checkout, from, 'HEAD');
    const flag = flagged(given);
    await new BoundaryChecker(services(request)).check({
      repository: host(given),
      pull: { number: 1, draft: false, headSha },
      games: [{ gameId: castle.gameId, slug: castle.slug, path: gamePath, ...(flag ? { hostFileGrants: flag } : {}) }],
    });
    const posted = calls.find(({ route }) => route.startsWith('POST') && route.endsWith('/check-runs'));
    return { allowed: posted?.parameters.conclusion === 'success', text: JSON.stringify(posted?.parameters.output) };
  };
  /** What `gm publish --check` answers for the same commit. */
  const localCheck = async () => {
    const audience = { listed: false, instanceAudience: 'private', repoVisibility: 'private' } as const;
    const { verdict } = await checkLocalBoundary({
      checkout,
      ref: 'HEAD',
      gamePath: '',
      visibility: 'private',
      blocklistFile,
      profileNames: [],
      assetsRoot: library,
      fileGrants: hostFileGrants(home, { ...castle, repo: { owner: 'Example', name: 'Castle' }, ...audience }),
    });
    return { allowed: verdict.allowed, text: JSON.stringify(verdict.reasons) };
  };
  return {
    commit,
    lock,
    releaseCheck,
    pullCheck,
    localCheck,
    checks: async (given?: Host) => [await releaseCheck(given), await pullCheck(given)],
    grant: (files = allGrants, game = castle) => writeHostGrants(home, game, files),
  };
}

function expectRefused(results: { allowed: boolean; text: string }[], ...details: string[]) {
  for (const { allowed, text } of results) {
    expect(allowed, text).toBe(false);
    for (const detail of details) expect(text).toContain(detail);
    expect(text).not.toContain(street);
  }
}

const ungranted = ['library asset bytes must be referenced', 'personal information (street address) at line 1'];

describe('host file grants', () => {
  it.each(['', 'ogm/'])('let exactly the named files through every check (metadata in "%s")', async (metadata) => {
    const game = await importedGame({ metadata });
    const today = [...(await game.checks()), await game.localCheck()];
    expectRefused(today, ...ungranted);
    expectRefused(today.slice(1, 2), 'repo files require free redistribution');
    expectRefused([today[0]!, today[2]!], 'rights do not allow redistribution in the repo');
    for (const { text } of today) expect(text).not.toContain('host grant');

    const path = game.grant();
    expect([...(await game.checks()), await game.localCheck()]).toEqual([granted, granted, granted]);
    expect(await game.releaseCheck({}, 'restore_game')).toEqual(granted);
    expectRefused([await game.releaseCheck({}, 'create_game')], ...ungranted);

    // Every check reads the grants again, so a revoked one counts at once.
    rmSync(path);
    expect([...(await game.checks()), await game.localCheck()]).toEqual(today);
  });

  it.each([
    ['private-rights', heroGrant],
    ['library-copy', buttonGrant],
    ['street-address', placesGrant],
  ])('name the file and the missing kind of grant, here %s', async (kind, missing) => {
    const game = await importedGame();
    const other = kind === 'street-address' ? 'private-rights' : 'street-address';
    for (const instead of [[], [{ ...missing, allow: other }]]) {
      game.grant([...allGrants.filter((item) => item !== missing), ...instead]);
      expectRefused([...(await game.checks()), await game.localCheck()], missing.path, `; no ${kind} host grant`);
    }
  });

  it.each<[string, Host]>([
    ['a public repository', { visibility: 'public' }],
    ['a game that the API does not call private', { hostFileGrants: undefined }],
  ])('do not apply to %s', async (_name, host) => {
    const game = await importedGame();
    const today = await game.checks(host);
    expectRefused(today, ...ungranted);
    game.grant();
    expect(await game.checks(host)).toEqual(today);
    // The file is not even read: a broken one changes nothing either.
    game.grant([{ ...heroGrant, allow: 'everything' }]);
    expect(await game.checks(host)).toEqual(today);
  });

  it('do not apply to a game in a shared repository', async () => {
    const game = await importedGame({ metadata: '', folder: 'games/castle/' });
    const today = await game.checks();
    expectRefused(today, ...ungranted);
    game.grant([...allGrants, ...allGrants.map((item) => ({ ...item, path: `games/castle/${item.path}` }))]);
    expect(await game.checks()).toEqual(today);
  });

  it.each(['public', null])('do not apply while the lock names the audience %s', async (audience) => {
    const game = await importedGame();
    // A public lock cannot even list a file that forbids redistribution.
    game.commit(game.lock(audience === 'public' ? [buttonEntry] : [heroEntry, buttonEntry], audience));
    const today = await game.checks();
    expectRefused(today, ...ungranted);
    game.grant();
    expect(await game.checks()).toEqual(today);
  });

  it('belong to one game in one repository', async () => {
    const game = await importedGame();
    const today = await game.checks();
    expectRefused(today, ...ungranted);
    game.grant(allGrants, { ...castle, gameId: 'g_other' });
    game.grant(allGrants, { ...castle, repo: 'example/other' });
    expect(await game.checks()).toEqual(today);
  });
});

describe('a host file grant', () => {
  it('covers only the same bytes at the same path', async () => {
    const game = await importedGame();
    game.grant();
    const art = `${hero}!`;
    const changed = { 'game/hero.txt': art, 'game/places.lua': `-- new\n${places}`, 'game/copy.lua': places };
    game.commit({ ...changed, ...game.lock([entry('game/hero.txt', art, 'none'), buttonEntry]) });
    const results = await game.checks();
    expectRefused(results, 'game/hero.txt', 'game/places.lua', 'game/copy.lua');
    expectRefused(results, 'no private-rights host grant', 'no street-address host grant');
    // The lock still names the granted bytes, but the file holds others.
    game.commit({ 'game/places.lua': places, 'game/copy.lua': '', ...game.lock([heroEntry, buttonEntry]) });
    expectRefused(await game.checks(), 'game/hero.txt');
  });

  it('is never read from the game repository', async () => {
    const game = await importedGame();
    const document = JSON.stringify({ version: 1, ...castle, blobs: [], files: allGrants });
    const file = `.config/ogm/blob-grants/${hash(castle.repo)}/${castle.gameId}.json`;
    const staged = JSON.stringify(allGrants);
    game.commit({ [file]: document, [`ogm/${file}`]: document });
    game.commit({ '.ogm-file-grants.json': staged, 'ogm/.ogm-file-grants.json': staged });
    expectRefused([...(await game.checks()), await game.localCheck()], ...ungranted);
  });

  it('refuses the game while the host cannot read its grant file', async () => {
    const game = await importedGame();
    game.grant([{ ...heroGrant, allow: 'everything' }, buttonGrant, placesGrant]);
    expectRefused([await game.releaseCheck()], 'gate error: HostGrantError');
    await expect(game.pullCheck()).rejects.toThrow('invalid standalone grant file');
  });

  it('leaves every other kind of personal information in the file refused', async () => {
    const game = await importedGame();
    const content = `${places}-- pat@mail.example.co.uk, +1 (415) 555-0134, Ada Example\n`;
    game.commit({ 'game/places.lua': content });
    game.grant([heroGrant, buttonGrant, grant('game/places.lua', content, 'street-address')]);
    const results = await game.checks();
    const others = ['email address', 'phone number', 'profile term'].map((other) => `(${other}) at line 2`);
    expectRefused(results, ...others);
    for (const { text } of results) expect(text).not.toContain('street address');
  });

  it('lifts no other refusal about rights', async () => {
    const blocked = await importedGame({ blocked: [heroGrant.sha256] });
    blocked.grant();
    expectRefused(await blocked.checks(), 'game/hero.txt', 'file matches a non-redistributable asset');

    const game = await importedGame();
    game.grant();
    const before = game.commit({ 'game/main.lua': 'return 1\n' });
    game.commit(game.lock([entry('game/hero.txt', hero, 'free'), buttonEntry]));
    expectRefused([await game.pullCheck({}, before)], 'lock change expands existing asset rights');
    game.commit(game.lock([heroEntry, { ...heroEntry, id: 't3:castle/stored', source: 'blob' }, buttonEntry]));
    expectRefused([await game.pullCheck({}, before)], 'game/hero.txt', 'bytes match a restricted blob');
    expectRefused([await game.releaseCheck()], 'game/hero.txt', 'rights do not allow redistribution in the repo');
  });

  it('is checked against the bytes in the repository even when a pull request leaves the file alone', async () => {
    const more = { 'game/new.txt': 'new art' };
    const newEntry = entry('game/new.txt', more['game/new.txt'], 'free');
    const game = await importedGame();
    game.grant();
    const before = game.commit({ 'game/main.lua': 'return 1\n' });
    game.commit({ ...more, ...game.lock([heroEntry, buttonEntry, newEntry]) });
    expect(await game.pullCheck({}, before)).toEqual(granted);

    const pins = [heroEntry, buttonEntry, buttonReference];
    const swapped = game.commit({ 'game/hero.txt': 'other', 'game/button.txt': 'other', ...game.lock(pins) });
    game.commit(game.lock([...pins, newEntry]));
    const results = [await game.pullCheck({}, swapped)];
    expectRefused(results, 'game/hero.txt', 'no private-rights host grant');
    expectRefused(results, 'game/button.txt', 'no library-copy host grant');
  });
});

it('a host file grant means nothing to the rules of a public or shared repository, or under a lock that is not private', () => {
  const file = { path: placesGrant.path, content: places, sha256: placesGrant.sha256, bytes: 34, binary: false };
  const lock = { version: 1, family: 'any', pov: 'side', assets: [] } as const;
  const input: BoundaryInput = {
    mode: 'tree',
    actor: 'platform',
    visibility: 'private',
    draft: false,
    files: [{ ...file, status: 'added' }],
    lockfile: { ...lock, assets: [], audience: 'private' },
    blocklist: new Set(),
    profileNames: [],
    gamePath: '',
    fileGrants: [{ ...placesGrant, allow: 'street-address' }],
  };
  expect(piiRule(input)).toEqual([]);
  for (const change of [
    { visibility: 'public' },
    { gamePath: 'games/castle' },
    { lockfile: { ...lock, assets: [], audience: 'public' } },
    { lockfile: { ...lock, assets: [] } },
    { lockfile: null },
  ] satisfies Partial<BoundaryInput>[])
    expect(piiRule({ ...input, ...change }), JSON.stringify(change)).toHaveLength(1);
});

describe('a host grant for a copy of a library file', () => {
  it('needs the host library itself to offer the file for free', async () => {
    const game = await importedGame({ card: 'paid' });
    game.grant();
    const missing = 'no library-copy host grant for a file the library offers for free';
    expectRefused([...(await game.checks()), await game.localCheck()], 'game/button.txt', missing);
  });

  it('never covers a library id', async () => {
    const game = await importedGame();
    game.grant();
    const before = game.commit(game.lock([heroEntry, buttonReference]));
    game.commit(game.lock([heroEntry, { ...buttonReference, source: 'vendored' }]));
    expectRefused(await game.checks(), 'game/button.txt', 'library assets must be referenced, not vendored');
    const kept = ['lock change expands existing asset rights', 'library assets must be referenced'];
    expectRefused([await game.pullCheck({}, before)], ...kept.map((detail) => `${libraryId}: ${detail}`));
  });

  it('is what lets a library reference become the same file in the repository', async () => {
    const game = await importedGame();
    const before = game.commit(game.lock([heroEntry, buttonReference]));
    game.commit(game.lock([heroEntry, buttonEntry]));
    game.grant();
    expect(await game.pullCheck({}, before)).toEqual(granted);
    game.grant([heroGrant, placesGrant]);
    expectRefused([await game.pullCheck({}, before)], 'game/button.txt', 'no library-copy host grant');
  });

  it('is also needed while the lock keeps the reference beside the copy', async () => {
    const game = await importedGame();
    game.commit(game.lock([heroEntry, buttonEntry, buttonReference]));
    game.grant();
    expect(await game.checks()).toEqual([granted, granted]);
    game.grant([heroGrant, placesGrant]);
    expectRefused(await game.checks(), `${libraryId} is a library asset`, 'no library-copy host grant');
  });
});

it('reaches the checks only when the API says that the game is private', async () => {
  const repository = { owner: 'Example', name: 'Castle', visibility: 'private', path: '', slug: castle.slug } as const;
  const active = { gameId: castle.gameId, ...repository };
  expect(groupActiveRepositories([active])[0]!.games).toEqual([{ gameId: castle.gameId, path: '' }]);
  expect(groupActiveRepositories([{ ...active, hostFileGrants: true }])[0]!.games).toEqual([
    { gameId: castle.gameId, path: '', slug: castle.slug, hostFileGrants: true },
  ]);

  const seen: unknown[] = [];
  const gate = {
    evaluate: async ({ hostFileGrants: flag }: { hostFileGrants?: true | undefined }) => {
      seen.push(flag);
      return { allowed: false, reasons: [] };
    },
  };
  const { checkout, commit } = gameRepository('');
  commit({ 'game/main.lua': 'return {}\n' });
  const { sha, request } = committedGitTree(checkout, 'HEAD');
  const context = contextWith(request, { gate }, repository);
  for (const given of [{}, { hostFileGrants: true }] as const) {
    const op = { gameId: castle.gameId, sha, ...given };
    await release({ kind: 'release', semver: '1.0.0', changelog: '', ...op }, context);
    await restoreGame({ kind: 'restore_game', ...op }, context);
  }
  expect(seen).toEqual([undefined, undefined, true, true]);
});
