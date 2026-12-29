import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';
import {
  createLibraryInventory,
  parseLibraryInventory,
  verifyLibraryHashes,
  verifyLibraryInventory,
} from '@ogm/asset-cards';

import { KIT_ASSET, addKitPack } from '../../../scripts/test/kit-pack.js';
import { renderStandaloneTemplate } from '../../game-repo-template/src/repo.js';
import { fakePin } from '../../game-repo-template/test/standalone-pin.js';
import { legacyBlobGrants, stagePublishAssets } from '../src/publish-assets.js';
import { ORC, SYNTY, emptyLibrary, preparedLibrary } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const inventoryFile = 'assets.inventory.json';

function game(): string {
  const cwd = tempDir('gm-inventory-game-');
  const path = 'art/item.woff2';
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), 'fixture');
  writeFileSync(
    join(cwd, 'assets.lock.json'),
    JSON.stringify({
      version: 1,
      family: 'any',
      pov: 'side',
      assets: [
        {
          id: 't3:fixture/art/item',
          path,
          sha256: createHash('sha256').update('fixture').digest('hex'),
          source: 'vendored',
          license: 'CC0-1.0',
          rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
          credit: {
            pack: 'fixture',
            title: 'Fixture',
            licenseSource: 'Fixture',
            attribution: 'none',
            source: { label: 'generated' },
          },
          added: '2026-12-15',
        },
      ],
    }),
  );
  return cwd;
}

async function snapshot(cwd: string, root: string): Promise<void> {
  const result = await gm(['assets', 'inventory'], { cwd, env: { OGM_ASSETS_ROOT: root } });
  expect(result, result.err.join('\n')).toMatchObject({ code: 0 });
  if (!existsSync(join(cwd, '.git'))) commitSnapshot(cwd);
}

function commitSnapshot(cwd: string): void {
  const run = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' });
  run('init', '-q');
  run('add', inventoryFile);
  const message = join(tempDir('gm-inventory-commit-'), 'message');
  writeFileSync(message, 'Add inventory\n');
  run('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-q', '-F', message);
}

function build(cwd: string, root?: string, env: Record<string, string> = {}) {
  return gm(['build', 'assets', '--strict', '--no-cache'], {
    cwd,
    env: { ...env, ...(root ? { OGM_ASSETS_ROOT: root } : {}) },
  });
}

describe('committed asset inventory', () => {
  it('generates a deterministic snapshot and builds owned assets offline', async () => {
    const cwd = game();
    const root = emptyLibrary();
    await snapshot(cwd, root);
    const first = readFileSync(join(cwd, inventoryFile), 'utf8');
    await snapshot(cwd, root);
    expect(readFileSync(join(cwd, inventoryFile), 'utf8')).toBe(first);
    expect((await build(cwd)).code).toBe(0);
  });

  it('builds and verifies a committed standalone scaffold with a vendored asset', async () => {
    const cwd = game();
    const root = emptyLibrary();
    const asset = JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8')).assets[0];
    const inventoryText = await createLibraryInventory(root, []);
    const libraryVerification = await verifyLibraryHashes(root, new Set([asset.sha256]), new Set([7]));
    const scaffold = renderStandaloneTemplate({
      slug: 'fixture',
      title: 'Fixture',
      repo: 'example/fixture',
      port: 4210,
      pin: fakePin,
      assets: [asset],
      vendoredFiles: [{ path: asset.path, content: 'fixture' }],
      inventoryText,
      libraryVerification,
      inventoryVerification: await verifyLibraryInventory(root, parseLibraryInventory(inventoryText)),
    });
    for (const file of scaffold.files) {
      const path = join(cwd, file.path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    const run = (...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'ignore' });
    run('init', '-q');
    run('add', 'assets.lock.json', inventoryFile, asset.path);
    const message = join(tempDir('gm-scaffold-commit-'), 'message');
    writeFileSync(message, 'Add game\n');
    run('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-q', '-F', message);
    const built = await build(cwd);
    expect(built.code, built.err.join('\n')).toBe(0);
    await expect(stagePublishAssets(cwd, tempDir('gm-scaffold-stage-'), root, null)).resolves.toBeUndefined();
  });

  it('uses recorded source rights for an offline derivative build', async () => {
    const cwd = game();
    const root = preparedLibrary();
    const path = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8'));
    lock.assets[0].derived_from = [ORC];
    writeFileSync(path, JSON.stringify(lock));
    await snapshot(cwd, root);
    const result = await build(cwd);
    expect(result.code, result.err.join('\n')).toBe(0);
  });

  it('vendors a pinned game-owned blob using the committed snapshot offline', async () => {
    const cwd = game();
    const blobs = tempDir('gm-inventory-blobs-');
    const path = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8'));
    lock.assets[0].source = 'blob';
    writeFileSync(path, JSON.stringify(lock));
    mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs/sha256', lock.assets[0].sha256), 'fixture');
    await snapshot(cwd, emptyLibrary());
    const result = await gm(['assets', 'vendor', lock.assets[0].id], { cwd, env: { OGM_BLOB_ROOT: blobs } });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(readFileSync(join(cwd, 'assets/fixture/art/item.woff2'), 'utf8')).toBe('fixture');
  });

  it('fails closed when the snapshot is missing or malformed', async () => {
    const cwd = game();
    const missing = await build(cwd);
    expect(missing.code).toBe(1);
    expect(missing.err.join('\n')).toContain(inventoryFile);
    writeFileSync(join(cwd, inventoryFile), '{not json');
    const malformed = await build(cwd);
    expect(malformed.code).toBe(1);
    expect(malformed.err.join('\n')).toContain(inventoryFile);
  });
});

describe('packs outside a committed inventory', () => {
  it('refuses a copy from a pack the game does not use, on the host and at publish', async () => {
    const cwd = game();
    const root = emptyLibrary();
    addKitPack(root, 'fixture');
    await snapshot(cwd, root);
    const result = await build(cwd, root);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('matches a library asset');
    await expect(stagePublishAssets(cwd, tempDir('gm-staged-'), root, null)).rejects.toThrow('matches a library asset');
  });

  it('refuses a snapshot made before the game used a pack', async () => {
    const cwd = game();
    await snapshot(cwd, emptyLibrary());
    const path = join(cwd, 'assets.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8'));
    lock.assets[0].derived_from = [KIT_ASSET];
    writeFileSync(path, JSON.stringify(lock));
    expect((await build(cwd)).err.join('\n')).toContain('assets.inventory.json does not cover kit');
  });
});

describe('committed inventory drift and staging', () => {
  it('refuses a valid snapshot that differs from the committed version', async () => {
    const cwd = game();
    const root = emptyLibrary();
    await snapshot(cwd, root);
    addKitPack(root);
    writeFileSync(join(cwd, inventoryFile), await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] }));
    const result = await build(cwd);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('committed');
  });

  it('does not let a staged marker bypass a readable committed HEAD', async () => {
    const cwd = game();
    const root = emptyLibrary();
    await snapshot(cwd, root);
    addKitPack(root);
    writeFileSync(join(cwd, inventoryFile), await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] }));
    const stage = tempDir('gm-forged-stage-');
    mkdirSync(join(stage, 'packs'));
    const digest = createHash('sha256')
      .update(readFileSync(join(cwd, inventoryFile)))
      .digest('hex');
    writeFileSync(join(stage, '.ogm-verified-inventory'), `${digest}\n`);
    const result = await build(cwd, stage, { OGM_PUBLISH_STAGED_ASSETS: stage });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('committed');
  });

  it('refuses a snapshot that disagrees with the reachable host library', async () => {
    const cwd = game();
    const root = emptyLibrary();
    const used = addKitPack(root);
    writeFileSync(join(cwd, inventoryFile), await createLibraryInventory(root, [], { assetIds: [KIT_ASSET] }));
    commitSnapshot(cwd);
    writeFileSync(used, 'changed!');
    const result = await build(cwd, root);
    expect(result.code).toBe(1);
    expect(result.err.join('\n').toLowerCase()).toContain('inventory');
    expect(result.err.join('\n').toLowerCase()).toContain('mismatch');
    const digest = createHash('sha256')
      .update(readFileSync(join(cwd, inventoryFile)))
      .digest('hex');
    writeFileSync(join(root, '.ogm-verified-inventory'), `${digest}\n`);
    const forged = await build(cwd, root, { OGM_PUBLISH_STAGED_ASSETS: root });
    expect(forged.code).toBe(1);
    expect(forged.err.join('\n').toLowerCase()).toContain('mismatch');
    await expect(stagePublishAssets(cwd, tempDir('gm-staged-'), root, null)).rejects.toThrow('mismatch');
  });

  it('checks the real host directly before publishing a game without a snapshot', async () => {
    // core #3407: no game commits a snapshot, so requiring one blocked every publish.
    const cwd = game();
    const stage = tempDir('gm-staged-');
    await stagePublishAssets(cwd, stage, emptyLibrary(), null);
    const built = await build(cwd, stage, { OGM_PUBLISH_STAGED_ASSETS: stage });
    expect(built.code, built.err.join('\n')).toBe(0);
    writeFileSync(join(stage, '.ogm-verified-inventory'), 'forged\n');
    expect((await build(cwd, stage, { OGM_PUBLISH_STAGED_ASSETS: stage })).code).toBe(1);
    await expect(stagePublishAssets(cwd, tempDir('gm-staged-'), null, null)).rejects.toThrow(
      'asset library is required',
    );
  });

  it('builds against a staged subset after the real host was verified', async () => {
    const cwd = game();
    const root = emptyLibrary();
    const stage = tempDir('gm-staged-');
    await snapshot(cwd, root);
    await stagePublishAssets(cwd, stage, root, null);
    const built = await build(cwd, stage, { OGM_PUBLISH_STAGED_ASSETS: stage });
    expect(built.code, built.err.join('\n')).toBe(0);
    writeFileSync(join(stage, '.ogm-verified-inventory'), 'forged\n');
    expect((await build(cwd, stage, { OGM_PUBLISH_STAGED_ASSETS: stage })).code).toBe(1);
  });

  it('uses the pinned staging marker in a gitless build sandbox', async () => {
    const committed = game();
    const root = emptyLibrary();
    const stage = tempDir('gm-staged-');
    await snapshot(committed, root);
    await stagePublishAssets(committed, stage, root, null);
    const sandbox = game();
    writeFileSync(join(sandbox, inventoryFile), readFileSync(join(committed, inventoryFile)));
    const built = await build(sandbox, stage, { OGM_PUBLISH_STAGED_ASSETS: stage });
    expect(built.code, built.err.join('\n')).toBe(0);
  });
});

it.each(['loading-assets.json', 'host-media/assets.lock.json'])(
  'builds when %s adds a source the game lock lacks, and still refuses a bad file there',
  async (manifest) => {
    // core #3537: Dusk Helm's listing logo names such a source, so every publish failed on assets/catalog.json.
    const cwd = game();
    const sha = (content: string) => createHash('sha256').update(content).digest('hex');
    const blobs = tempDir('gm-media-blobs-');
    mkdirSync(join(blobs, 'blobs/sha256'), { recursive: true });
    writeFileSync(join(blobs, 'blobs/sha256', sha('logo')), 'logo');
    const lock = JSON.parse(readFileSync(join(cwd, 'assets.lock.json'), 'utf8'));
    const logo = {
      ...lock.assets[0],
      id: 't3:fixture/logo',
      path: 'art/logo.png',
      sha256: sha('logo'),
      source: 'blob',
    };
    const stageWith = async (change: object, root: string) => {
      mkdirSync(dirname(join(cwd, manifest)), { recursive: true });
      writeFileSync(join(cwd, manifest), JSON.stringify({ assets: [{ ...logo, ...change }] }));
      const stage = tempDir('gm-staged-');
      await stagePublishAssets(cwd, stage, root, blobs, 'public', await legacyBlobGrants(cwd));
      return stage;
    };

    const stage = await stageWith({ derived_from: ['t3:fixture/source/approved-logo'] }, emptyLibrary());
    const built = await build(cwd, stage, { OGM_PUBLISH_STAGED_ASSETS: stage });
    expect(built.code, built.err.join('\n')).toBe(0);
    // Games build with an older, pinned gm-cli that computes this same value; a new recipe would stop their publishes.
    expect(readFileSync(join(stage, '.ogm-verified-inventory'), 'utf8')).toBe(
      '1cb72429a9d10a0a76f74aa4800f5c88fdfc5afa6cf98cf48be085d8d2e7293d\n',
    );

    // With an empty game lock, only the file in this manifest can trigger the checks.
    writeFileSync(join(cwd, 'assets.lock.json'), JSON.stringify({ ...lock, assets: [] }));
    writeFileSync(join(cwd, logo.path), 'orc-bytes');
    const library = preparedLibrary();
    for (const [change, refusal] of [
      [{ rights: { ...logo.rights, uses: ['placeholder'] } }, 'cannot be used in a published build'],
      [{ source: 'vendored', derived_from: [SYNTY] }, 'derivative exceeds source rights'],
      [{ source: 'vendored', sha256: sha('orc-bytes') }, 'vendored file matches a library asset'],
    ] as const)
      await expect(stageWith(change, library)).rejects.toThrow(refusal);
  },
);
