import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { createLibraryInventory, parseLibraryInventory, verifyLibraryInventory } from '@ogm/asset-cards';
import type { AssetsLock } from '@ogm/contracts';

import { KIT_ASSET, addKitPack } from '../../../../scripts/test/kit-pack.js';
import { buildInlineTreeInput } from '../../src/boundary/inputs.js';
import { RealBoundaryGate } from '../../src/publish-gate/gate.js';
import { contextWith } from '../helpers.js';
import { treeRequest } from './tree-fixture.js';

it('rejects duplicate inline inventory files', () => {
  expect(() =>
    buildInlineTreeInput({
      files: [
        { path: 'assets.inventory.json', content: '{}' },
        { path: './assets.inventory.json', content: '{}' },
      ],
      visibility: 'private',
      blocklist: new Set(),
      profileNames: [],
    }),
  ).toThrow('duplicate asset inventory files');
});

it('refuses publishing when the committed inventory is invalid, even with an accessible library', async () => {
  const root = mkdtempSync(join(tmpdir(), 'release-inventory-'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  const contents = 'independent art';
  const lock: AssetsLock = {
    version: 1,
    family: 'any',
    pov: 'iso',
    assets: [
      {
        id: 't3:game/art/asset',
        path: 'art/asset.txt',
        sha256: createHash('sha256').update(contents).digest('hex'),
        source: 'vendored',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        added: '2026-12-15',
      },
    ],
  };
  const request = treeRequest(lock, { 'art/asset.txt': contents, 'assets.inventory.json': '{"invalid":true}' });
  const gate = new RealBoundaryGate({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot: root,
  });

  const verdict = await gate.evaluate({
    kind: 'release',
    gameId: 'game-1',
    repository: { owner: 'alice', name: 'game', visibility: 'private' },
    sha: 'release-sha',
  });
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons.some(({ detail }) => detail.includes('inventory'))).toBe(true);
});

it('refuses a release after a file of a used pack changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'release-inventory-drift-'));
  const used = addKitPack(root);
  const snapshot = await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] });
  const inventory = parseLibraryInventory(snapshot);
  await verifyLibraryInventory(root, inventory);
  const contents = 'independent art';
  const lock: AssetsLock = {
    version: 1,
    family: 'any',
    pov: 'iso',
    assets: [
      {
        id: 't3:game/art/asset',
        path: 'art/asset.txt',
        sha256: createHash('sha256').update(contents).digest('hex'),
        source: 'vendored',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        added: '2026-12-15',
      },
    ],
  };
  const request = treeRequest(lock, { 'art/asset.txt': contents, 'assets.inventory.json': snapshot });
  const gate = new RealBoundaryGate({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot: root,
  });
  const release = {
    kind: 'release' as const,
    gameId: 'game-1',
    repository: { owner: 'alice', name: 'game', visibility: 'private' as const },
    sha: 'release-sha',
  };
  expect((await gate.evaluate(release)).allowed).toBe(true);
  writeFileSync(used, 'changed!');

  const verdict = await gate.evaluate(release);
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons.some(({ detail }) => detail.includes('inventory mismatch'))).toBe(true);
});

it('reports all release findings alongside a host inventory mismatch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'release-inventory-report-'));
  const used = addKitPack(root);
  const snapshot = await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] });
  writeFileSync(used, 'changed!');
  const lock: AssetsLock = { version: 1, family: 'any', pov: 'iso', assets: [] };
  const token = `ghp_${'x'.repeat(25)}`;
  const source = Array.from({ length: 60 }, () => `const key = '${token}';`).join('\n');
  const request = treeRequest(lock, { 'assets.inventory.json': snapshot, 'src/config.ts': source });
  const gate = new RealBoundaryGate({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot: root,
  });

  const verdict = await gate.evaluate({
    kind: 'release',
    gameId: 'game-1',
    repository: { owner: 'alice', name: 'game', visibility: 'private' },
    sha: 'release-sha',
  });
  expect(verdict.reasons.filter(({ code }) => code === 'secret')).toHaveLength(60);
  expect(verdict.reasons.some(({ detail }) => detail.includes('inventory mismatch'))).toBe(true);
});

it('accepts a checked inventory with nonempty packed hashes at the release boundary', async () => {
  const root = mkdtempSync(join(tmpdir(), 'release-packed-inventory-'));
  const pack = join(root, 'packs', 'fixture');
  mkdirSync(join(pack, '1', 'extracted'), { recursive: true });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'fixture', version: '1', files: 1 }], inspiration: [] }),
  );
  writeFileSync(
    join(pack, 'pack.json'),
    JSON.stringify({ id: 'fixture', current: '1', versions: { '1': { extracted_files: 1 } } }),
  );
  writeFileSync(join(pack, '1', 'extracted', 'library.txt'), 'a library file');
  const snapshot = await createLibraryInventory(root, []);
  const contents = 'independent art';
  const lock: AssetsLock = {
    version: 1,
    family: 'any',
    pov: 'iso',
    assets: [
      {
        id: 't3:game/art/asset',
        path: 'art/asset.txt',
        sha256: createHash('sha256').update(contents).digest('hex'),
        source: 'vendored',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        added: '2026-12-15',
      },
    ],
  };
  const request = treeRequest(lock, { 'art/asset.txt': contents, 'assets.inventory.json': snapshot });
  const gate = new RealBoundaryGate({
    app: contextWith(request).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot: root,
  });
  await expect(
    gate.evaluate({
      kind: 'release',
      gameId: 'game-1',
      repository: { owner: 'alice', name: 'game', visibility: 'private' },
      sha: 'release-sha',
    }),
  ).resolves.toEqual({ allowed: true, reasons: [] });

  // Duplicate keys must remain visible to the secret scanner even when JSON parsing keeps the later value.
  const token = `ghp_${'x'.repeat(25)}`;
  const version = JSON.parse(snapshot).version;
  const duplicate = snapshot.replace(`"version":${version}`, `"version":"${token}","version":${version}`);
  const suspicious = new RealBoundaryGate({
    app: contextWith(treeRequest(lock, { 'art/asset.txt': contents, 'assets.inventory.json': duplicate })).app,
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot: root,
  });
  const verdict = await suspicious.evaluate({
    kind: 'release',
    gameId: 'game-1',
    repository: { owner: 'alice', name: 'game', visibility: 'private' },
    sha: 'release-sha',
  });
  expect(verdict.reasons).toContainEqual(expect.objectContaining({ code: 'secret' }));
});

// Going back is a release too: refused for every game until #4519.
it.each(['release', 'restore_game'] as const)(
  'checks a %s without a committed inventory against the host, scoped to the packs the game ships',
  async (kind) => {
    // core #3407: no game commits a snapshot, so requiring one refused every release.
    const root = mkdtempSync(join(tmpdir(), 'release-host-check-'));
    const stale = join(root, 'packs', 'unrelated');
    mkdirSync(join(stale, '1', 'extracted'), { recursive: true });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'unrelated', version: '1', files: 2 }], inspiration: [] }),
    );
    writeFileSync(
      join(stale, 'pack.json'),
      JSON.stringify({ id: 'unrelated', current: '1', versions: { '1': { extracted_files: 2 } } }),
    );
    writeFileSync(join(stale, '1', 'extracted', 'library.txt'), 'a library file');
    const lockFor = (contents: string): AssetsLock => ({
      version: 1,
      family: 'any',
      pov: 'iso',
      assets: [
        {
          id: 't3:game/art/asset',
          path: 'art/asset.txt',
          sha256: createHash('sha256').update(contents).digest('hex'),
          source: 'vendored',
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          added: '2026-12-18',
        },
      ],
    });
    const release = {
      kind,
      gameId: 'game-1',
      repository: { owner: 'alice', name: 'game', visibility: 'private' as const },
      sha: 'release-sha',
    };
    const gateFor = (contents: string) =>
      new RealBoundaryGate({
        app: contextWith(treeRequest(lockFor(contents), { 'art/asset.txt': contents })).app,
        api: { activeRepositories: async () => [], piiTerms: async () => [] },
        blocklist: { load: async () => new Set<string>() },
        assetsRoot: root,
      });

    const own = await gateFor('independent art').evaluate(release);
    expect(own.allowed, JSON.stringify(own.reasons)).toBe(true);
    const copied = await gateFor('a library file').evaluate(release);
    expect(copied.allowed).toBe(false);
  },
);

// Each host check of a large game takes minutes, and a browser gives up after five (#4519).
it('checks the files of a rollback once, and those of any other release anew', async () => {
  const root = mkdtempSync(join(tmpdir(), 'rollback-once-'));
  mkdirSync(join(root, 'packs'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  const contents = 'independent art';
  const lock: AssetsLock = {
    version: 1,
    family: 'any',
    pov: 'iso',
    assets: [
      {
        id: 't3:game/art/asset',
        path: 'art/asset.txt',
        sha256: createHash('sha256').update(contents).digest('hex'),
        source: 'vendored',
        license: 'CC0-1.0',
        rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
        added: '2026-12-27',
      },
    ],
  };
  let files: Record<string, string> = { 'art/asset.txt': contents };
  const gate = new RealBoundaryGate({
    app: {
      forOwner: async (owner: string) => contextWith(treeRequest(lock, files)).app.forOwner(owner),
      identity: async () => ({ name: 'Bot', email: 'bot@example.invalid' }),
    } as ConstructorParameters<typeof RealBoundaryGate>[0]['app'],
    api: { activeRepositories: async () => [], piiTerms: async () => [] },
    blocklist: { load: async () => new Set<string>() },
    assetsRoot: root,
  });
  const check = async (kind: 'release' | 'restore_game') => {
    const repository = { owner: 'alice', name: 'game', visibility: 'private' as const };
    return (await gate.evaluate({ kind, gameId: 'game-1', repository, sha: 'sha' })).allowed;
  };
  expect(await check('restore_game')).toBe(true);
  // From here on every real check fails.
  rmSync(root, { recursive: true });
  expect(await check('release')).toBe(true);
  expect(await check('release')).toBe(false);

  mkdirSync(join(root, 'packs'), { recursive: true });
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  expect(await check('restore_game')).toBe(true);
  rmSync(root, { recursive: true });
  files = { ...files, 'src/new.ts': 'export {};' };
  expect(await check('release')).toBe(false);
});

it('compares the files of a copied game with the host library, as for a release, when it has no inventory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'copy-inventory-'));
  addKitPack(root, 'pack file');
  const evaluate = (contents: string) => {
    const lock: AssetsLock = {
      version: 1,
      family: 'any',
      pov: 'iso',
      assets: [
        {
          id: 't3:lantern/art/lamp',
          path: 'art/lamp.txt',
          sha256: createHash('sha256').update(contents).digest('hex'),
          source: 'vendored',
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          added: '2027-01-01',
        },
      ],
    };
    return new RealBoundaryGate({
      app: contextWith(treeRequest(lock, { 'art/lamp.txt': contents })).app,
      api: { activeRepositories: async () => [], piiTerms: async () => [] },
      blocklist: { load: async () => new Set<string>() },
      assetsRoot: root,
    }).evaluate({
      kind: 'create_game',
      gameId: 'game-2',
      repository: { owner: 'alice', name: 'game', visibility: 'private' },
      sha: 'copy-sha',
    });
  };
  expect(await evaluate('drawn for this game')).toEqual({ allowed: true, reasons: [] });
  expect(await evaluate('pack file')).toMatchObject({ allowed: false });
});
