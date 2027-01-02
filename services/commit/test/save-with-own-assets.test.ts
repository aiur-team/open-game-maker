import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLibraryInventory, parseLibraryInventory } from '@ogm/asset-cards';
import { compareLockAssetIds, SLOT_MUSIC_PHASE, type AssetsLock, type CommitOp, type LockEntry } from '@ogm/contracts';
import { derivativeSourceIds } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

import { fixtureAssetInventory } from '../../../scripts/test/fixture-asset-inventory.js';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { buildInlineDiffInput } from '../src/boundary/inputs.js';
import type { LockTransitionInput } from '../src/boundary/pinned-files.js';
import { withVerifiedSources } from '../src/boundary/verified-sources.js';
import { GitHubRequestError } from '../src/github-request.js';
import { executeOperation } from '../src/ops/registry.js';
import { RealBoundaryGate } from '../src/publish-gate/gate.js';
import { contextWith, fakeRequest } from './helpers.js';
import { setup } from './lock-slot-fixtures.js';
import { encoded } from './publish-gate/tree-fixture.js';

/*
 * core #3680: a game shaped like Blobs. It pins files of its own, some made from library assets, and commits no
 * `assets.inventory.json`. Every check here is the real one, over the asset-card fixture library.
 */
const library = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library/', import.meta.url));
const GAME = 'games/castle-game';
const ALLOWLIST = 'games/castle-game/assets.allow.json';
const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';
const WALL = 't1:kenney-mini-dungeon/wall@2.0';
const SONG = 't1:kenney-music-loops/loops/night-patrol@1.1';
const MISSING = { code: 'rights', path: 'assets.inventory.json', detail: 'asset inventory manifest is missing' };

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const free: LockEntry['rights'] = { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null };

/** The credit data every lock entry needs before CREDITS.md can be written. */
const credit: LockEntry['credit'] = {
  pack: 'fixture',
  title: 'Fixture',
  licenseSource: 'License.txt',
  attribution: 'none required',
  source: { label: 'fixture' },
};

function entry(id: string, path: string, extra: Partial<LockEntry> = {}): LockEntry {
  return { id, path, sha256: sha(path), license: 'CC0-1.0', rights: free, credit, added: '2026-12-20', ...extra };
}

function reference(id: string, extra: Partial<LockEntry> = {}): LockEntry {
  return entry(id, 'file.ogg', { source: 'library', sha256: sha(id), ...extra });
}

const model = entry('t3:castle-game/orc', 'assets/orc.glb', { source: 'vendored', derived_from: [ORC] });
const sheet = entry('t3:castle-game/sheet', 'src/assets/sheet.webp', {
  files: [{ path: 'src/sheet.json', sha256: sha('src/sheet.json') }],
});
/* Like Blobs' button frames: its source is a stored blob, which was made from a library asset. */
const frame = entry('t3:castle-game/frame', 'src/assets/frame.webp', { derived_from: ['t3:castle-game/button'] });
const button = entry('t3:castle-game/button', 'button.png', { source: 'blob', derived_from: [WALL] });
const held = reference('t1:kaykit-adventurers/knight@1.0');

function lockOf(assets: LockEntry[], settings: Partial<AssetsLock> = {}): string {
  const sorted = [...assets].sort((left, right) => compareLockAssetIds(left.id, right.id));
  return JSON.stringify({
    version: 1,
    minor: 8,
    family: 'any',
    pov: 'iso',
    audience: 'private',
    ...settings,
    assets: sorted,
  });
}
const owned = [model, sheet, frame, button, held];
const design = (globals: Record<string, unknown>) => JSON.stringify({ schemaVersion: 1, globals, entities: {} });
const camera = { position: [0, 5, 5], target: [0, 0, 0], zoom: 1 };

function gameFiles(): Record<string, string | undefined> {
  return {
    [`${GAME}/assets.lock.json`]: lockOf(owned),
    [`${GAME}/gm.manifest.json`]: '{}',
    [`${GAME}/vite.config.ts`]: "gm({ designDir: fileURLToPath(new URL('./design/game/', import.meta.url)) })",
    [`${GAME}/design/game/design.json`]: design({ speed: 1 }),
    [ALLOWLIST]: JSON.stringify({ version: 1, assets: [{ id: SONG, addedBy: 'creator' }] }),
    ...Object.fromEntries(
      ['assets/orc.glb', 'src/assets/sheet.webp', 'src/sheet.json', 'src/assets/frame.webp'].map((path) => [
        `${GAME}/${path}`,
        path,
      ]),
    ),
  };
}

/** The instance repository behind the real gate; pull request 1 changes `pull`. */
function gameRepository(options: { files?: Record<string, string | undefined>; root?: string; pull?: string[] } = {}) {
  const files = new Map(Object.entries({ ...gameFiles(), ...options.files }).filter(([, text]) => text !== undefined));
  const read = (path: unknown) => {
    const content = files.get(String(path));
    if (content === undefined) throw new GitHubRequestError('missing', 404);
    return encoded(content);
  };
  const written: { path: string; content: string }[] = [];
  const { request } = fakeRequest(({ route, parameters }) => {
    if (route.endsWith('/git/ref/{ref}')) return { object: { sha: 'main-sha' } };
    if (route.endsWith('/contents/{path}')) return read(parameters.path);
    if (route.endsWith('/git/blobs/{file_sha}')) return read(parameters.file_sha);
    if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree-sha' } };
    if (route.endsWith('/git/trees/{tree_sha}')) {
      const tree = [...files.keys()].map((path) => ({
        path,
        type: 'blob',
        mode: '100644',
        sha: path,
        size: read(path).size,
      }));
      return { truncated: false, tree };
    }
    if (route.endsWith('/pulls/{pull_number}/files')) {
      return (options.pull ?? []).map((path) => ({ filename: path, status: 'modified', sha: path }));
    }
    if (route.endsWith('/pulls/{pull_number}')) return { head: { sha: 'main-sha' }, base: { sha: 'main-sha' } };
    if (route.endsWith('/git/trees')) {
      written.push(...(parameters.tree as typeof written));
      return { sha: 'next-tree' };
    }
    if (route.endsWith('/git/commits')) return { sha: 'next-sha' };
    if (route.endsWith('/git/refs/{ref}')) return {};
    throw new Error(`unexpected route ${route}`);
  });
  const context = contextWith(request);
  context.gate = new RealBoundaryGate({
    app: context.app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    ...(options.root === '' ? {} : { assetsRoot: options.root ?? library }),
  });
  const gameId = 'game-1';
  const at = { gameId, repository: { owner: 'alice', name: 'instance', visibility: 'private' as const } };
  return { context, written, request, at: { ...at, sha: 'main-sha', gamePath: GAME } };
}

/** What the gate says about a save that writes these files of the game. */
async function save(files: Record<string, string>, options: Parameters<typeof gameRepository>[0] = {}) {
  const { context, at } = gameRepository(options);
  const changed = Object.entries(files).map(([path, content]) => ({ path: `${GAME}/${path}`, content }));
  return context.gate.evaluate({ kind: 'fold_design', ...at, files: changed });
}

const at = '2026-12-22T00:00:00.000Z';
const song: CommitOp = {
  kind: 'lock_slot_assets',
  gameId: 'game-1',
  entries: [reference(SONG, { phase: SLOT_MUSIC_PHASE })],
};
const defaults: CommitOp = {
  kind: 'fold_design',
  gameId: 'game-1',
  base: 'main-sha',
  files: [
    {
      path: 'design/design.json',
      content: design({ speed: 2, 'scenery.settings': { version: 1, lighting: 'night', terrain: [], camera } }),
    },
  ],
};
const allowed: CommitOp = {
  kind: 'update_asset_allowlist',
  gameId: 'game-1',
  additions: [{ id: ORC, addedBy: 'creator' }],
  removals: [],
  decisions: [{ id: ORC, state: 'allowed', at, decidedBy: 'creator' }],
};

describe('editor saves in a game with asset files of its own', () => {
  it.each([
    ['a picked song', song, ['assets.lock.json', 'CREDITS.md', 'gm.manifest.json'].map((file) => `${GAME}/${file}`)],
    [
      'design values as the default',
      defaults,
      ['scenery.json', 'design/game/design.json'].map((file) => `${GAME}/${file}`),
    ],
    ['an allowed-assets change', allowed, [ALLOWLIST, 'games/castle-game/assets.decisions.json']],
  ])('saves %s', async (_what, operation, paths) => {
    const { context, written } = gameRepository();
    expect(await executeOperation(operation, context)).toMatchObject({ ok: true, sha: 'next-sha' });
    expect(written.map(({ path }) => path)).toEqual(paths);
  });

  it('refuses a picked asset without in-game rights', async () => {
    const placeholder = reference(SONG, { rights: { ...free, uses: ['placeholder'] } });
    const { context, written } = gameRepository();
    expect(await executeOperation({ ...song, entries: [placeholder] }, context)).toMatchObject({ ok: false });
    expect(written).toEqual([]);
    // The gate refuses it too, for that reason alone.
    expect(await save({ 'assets.lock.json': lockOf([...owned, placeholder]) })).toEqual({
      allowed: false,
      reasons: [{ code: 'rights', path: 'file.ogg', detail: `${SONG}: rights do not allow in-game use` }],
    });
  });

  it('refuses while the library cannot vouch for what the game made its own files from', async () => {
    const details = async (root: string) => {
      const result = await executeOperation(defaults, gameRepository({ root }).context);
      return result.ok ? [] : result.verdict.reasons.map(({ detail }) => detail).sort();
    };
    const unverified = {
      frame: `t3:castle-game/frame: source rights cannot be verified for ${WALL}`,
      orc: `t3:castle-game/orc: source rights cannot be verified for ${ORC}`,
    };
    expect(await details('')).toEqual([unverified.frame, unverified.orc]);

    const root = mkdtempSync(join(tmpdir(), 'save-with-own-assets-'));
    try {
      cpSync(library, root, { recursive: true });
      const cards = join(root, 'packs/kenney-mini-dungeon/cards');
      const orc = join(cards, 'character-orc.card.json');
      writeFileSync(orc, JSON.stringify({ ...JSON.parse(readFileSync(orc, 'utf8')), status: 'quarantined' }));
      expect(await details(root)).toEqual([unverified.orc]);
      // A folder that links to itself cannot be read.
      rmSync(cards, { recursive: true });
      symlinkSync('cards', cards);
      expect(await details(root)).toContain('host asset library verification is unavailable');
    } finally {
      rmSync(root, { recursive: true });
    }
  });
});

describe('a picked song from a pack the game has not used yet (#4964)', () => {
  const INVENTORY = `${GAME}/assets.inventory.json`;
  // An inventory needs the catalogue the host library keeps beside its packs.
  const host = testTempDir('save-new-pack-');
  cpSync(library, host, { recursive: true });
  fixtureAssetInventory(host);
  // The fixture library has no pack for the held reference.
  const mine = owned.filter((asset) => asset !== held);
  const inventory = async () => ({
    [`${GAME}/assets.lock.json`]: lockOf(mine),
    [INVENTORY]: await createLibraryInventory(host, mine.flatMap(derivativeSourceIds), {
      assetIds: mine.map(({ id }) => id),
    }),
  });

  it('extends the inventory in the same commit, so the song is locked and copied with the game', async () => {
    const files = await inventory();
    expect(parseLibraryInventory(files[INVENTORY]).packs).not.toContain('kenney-music-loops');
    const { context, written } = gameRepository({ files, root: host });
    expect(await executeOperation(song, { ...context, assetsRoot: host })).toMatchObject({ ok: true });
    expect(written.map(({ path }) => path)).toContain(INVENTORY);
    const after = written.find(({ path }) => path === INVENTORY)!.content;
    expect(parseLibraryInventory(after).packs).toContain('kenney-music-loops');
    // The next build ships it: the release check finds nothing wrong with the inventory or the song.
    const saved = Object.fromEntries(written.map(({ path, content }) => [path, content]));
    const next = gameRepository({ files: { ...files, ...saved }, root: host });
    expect(await next.context.gate.evaluate({ ...next.at, kind: 'release' })).toEqual({ allowed: true, reasons: [] });
  });

  it.each([
    ['is not on this host', undefined],
    ['cannot be read', join(host, 'gone')],
  ])('says the pack is not set up when the library %s', async (_why, assetsRoot) => {
    const { context, written } = gameRepository({ files: await inventory(), root: host });
    expect(await executeOperation(song, { ...context, assetsRoot })).toMatchObject({
      ok: false,
      verdict: {
        reasons: [
          { detail: 'asset inventory does not cover kenney-music-loops and could not be refreshed from the library' },
        ],
      },
    });
    expect(written).toEqual([]);
  });

  it('extends the inventory of an imported game in its ogm folder', async () => {
    const files = await inventory();
    const at = (file: string) => `ogm/${file}`;
    const { context, tree } = setup(
      {
        [at('gm.manifest.json')]: '{}',
        [at('assets.allow.json')]: gameFiles()[ALLOWLIST],
        [at('assets.lock.json')]: files[`${GAME}/assets.lock.json`],
        [at('assets.inventory.json')]: files[INVENTORY],
      },
      { path: '' },
    );
    expect(await executeOperation(song, { ...context, assetsRoot: host })).toMatchObject({ ok: true });
    const names = ['assets.lock.json', 'CREDITS.md', 'assets.inventory.json', 'gm.manifest.json'];
    expect(tree()!.map(({ path }) => path)).toEqual(names.map(at));
    expect(parseLibraryInventory(tree()![2]!.content).packs).toContain('kenney-music-loops');
  });

  it('still refuses a pack the game has not allowed, and writes nothing', async () => {
    const { context, written } = gameRepository({
      files: { ...(await inventory()), [ALLOWLIST]: JSON.stringify({ version: 1, assets: [] }) },
      root: host,
    });
    const result = await executeOperation(song, { ...context, assetsRoot: host });
    expect(result).toMatchObject({
      ok: false,
      verdict: { reasons: [{ detail: `${SONG}: not on the game's asset allowlist` }] },
    });
    expect(written).toEqual([]);
  });
});

describe('every other commit still needs the inventory', () => {
  it.each([
    ['changes an asset file', { 'assets/orc.glb': 'other bytes' }],
    ['changes a data file that belongs to an asset', { 'src/sheet.json': design({}) }],
    ['adds a file no lock entry names to an asset folder', { 'src/assets/extra.json': design({}) }],
    ['adds a file to an art folder, in capitals', { 'Art/extra.json': design({}) }],
    ['adds a list of source assets', { 'source-assets/models.json': '{"assets":[]}' }],
    ['adds a drawing', { 'src/logo.svg': '<svg/>' }],
    ['adds bytes to a file the saves write', { 'CREDITS.md': '\0' }],
    ['puts design values in a file that is not JSON', { 'src/values.ts': design({}) }],
    [
      'adds more than design values to a design file',
      { 'design/game/design.json': `{"assets":[],${design({}).slice(1)}` },
    ],
    ['changes the lock of its host media', { 'host-media/assets.lock.json': lockOf([]) }],
    ['changes the list of its loading art', { 'loading-assets.json': '{"assets":[]}' }],
    ['empties the inventory', { 'assets.inventory.json': '' }],
  ])('refuses a commit that %s', async (_what, files) => {
    expect((await save(files as Record<string, string>)).reasons).toContainEqual(MISSING);
  });

  const others = owned.filter((asset) => asset !== model);
  it.each<[string, string]>([
    ['hash', lockOf([...others, { ...model, sha256: sha('other') }])],
    ['path', lockOf([...others, { ...model, path: 'vite.config.ts' }])],
    ['id', lockOf([...others, { ...model, id: 't3:castle-game/renamed' }])],
    ['licence', lockOf([...others, { ...model, license: 'CC-BY-4.0' }])],
    ['rights', lockOf([...others, { ...model, rights: { ...free, uses: ['in-game', 'placeholder'] } }])],
    ['sources', lockOf([...others, { ...model, derived_from: [] }])],
    ['companion files', lockOf([...others, { ...model, files: sheet.files! }])],
    ['storage', lockOf([...others, { ...model, source: 'library', id: ORC }])],
  ])('refuses a new %s for an asset file in the lock', async (_what, lock) => {
    expect((await save({ 'assets.lock.json': lock })).reasons).toContainEqual(MISSING);
  });

  it.each<[string, string]>([
    ['drops an asset file from the lock', lockOf(others)],
    ['adds an asset file to the lock', lockOf([...owned, entry('t3:castle-game/new', 'vite.config.ts')])],
    ['adds a stored blob to the lock', lockOf([...owned, { ...button, id: 't3:castle-game/other' }])],
    ['changes a library reference', lockOf([...owned.slice(0, -1), { ...held, sha256: sha('other') }])],
    ['drops a library reference', lockOf(owned.slice(0, -1))],
    ['opens the game to the public', lockOf(owned, { audience: 'public' })],
  ])('refuses a commit that %s', async (_what, lock) => {
    expect((await save({ 'assets.lock.json': lock })).reasons).toContainEqual(MISSING);
  });

  it('refuses a first lock, which has nothing to compare with', async () => {
    const files = { [`${GAME}/assets.lock.json`]: undefined };
    expect((await save({ 'assets.lock.json': lockOf(owned) }, { files })).reasons).toContainEqual(MISSING);
  });

  it('refuses removals, renames, links and anything it cannot compare', async () => {
    const { request, at } = gameRepository();
    const input: LockTransitionInput = await buildInlineDiffInput({
      request,
      ...at,
      baseSha: 'main-sha',
      files: [{ path: `${GAME}/assets.lock.json`, content: lockOf([...owned, reference(SONG)]) }],
      blocklist: new Set(),
      profileNames: [],
    });
    const failure = async (checked: LockTransitionInput) =>
      (await withVerifiedSources(checked, library)).inventoryFailure;
    expect(await failure(input)).toBeUndefined();

    const file = { ...input.files[0]!, path: `${GAME}/gm.manifest.json` };
    expect(await failure({ ...input, files: [file] })).toBeUndefined();
    const removed = (path: string) => ({ ...file, path: `${GAME}/${path}`, status: 'removed' as const });
    const without = (key: 'baseLockfile' | 'exactFiles') =>
      Object.fromEntries(Object.entries(input).filter(([name]) => name !== key)) as LockTransitionInput;
    const refused: Record<string, LockTransitionInput> = {
      'a removed asset file': { ...input, files: [removed('src/assets/sheet.webp')] },
      'any removed file': { ...input, files: [removed('CREDITS.md')] },
      'a renamed data file of an asset': {
        ...input,
        files: [removed('src/sheet.json'), { ...file, status: 'renamed' }],
      },
      'a symbolic link': { ...input, files: [{ ...file, mode: '120000' }] },
      'a changed lock without its base': without('baseLockfile'),
      'a changed lock missing from the files': {
        ...input,
        files: [file],
        baseLockfile: { ...input.lockfile!, pov: 'side' },
      },
      'a file list from elsewhere': without('exactFiles'),
      'a whole tree': { ...input, mode: 'tree' },
      'a promotion to shared packages': { ...input, promotion: true },
    };
    for (const [what, checked] of Object.entries(refused)) expect(await failure(checked), what).toBe(MISSING.detail);
    const release = await withVerifiedSources(input, undefined, { requireHost: true });
    expect(release.inventoryFailure).toBe(MISSING.detail);
  });

  it('keeps pull requests, rollbacks and releases as strict as before', async () => {
    const { context, at } = gameRepository({ root: '', pull: [`${GAME}/design/game/design.json`] });
    for (const check of [{ kind: 'merge', prNumber: 1 }, { kind: 'restore_game' }, { kind: 'release' }] as const) {
      expect((await context.gate.evaluate({ ...at, ...check })).reasons, check.kind).toContainEqual(MISSING);
    }
  });
});
