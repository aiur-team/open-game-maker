import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';
import { verifiedAssetSources, verifyLibraryHashes } from '@ogm/asset-cards';

import { renderStandaloneTemplate, type StandaloneCtx } from '../src/index.js';
import { fakePin } from './standalone-pin.js';

const ctx: StandaloneCtx = {
  slug: 'lantern',
  title: 'Lantern',
  repo: 'example/lantern',
  port: 4210,
  pin: fakePin,
};
const libraryFixture = fileURLToPath(new URL('../../asset-cards/test/fixtures/library/', import.meta.url));
const sourceId = 't1:kenney-mini-dungeon/character-orc@2.0';

function inventory(): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-template-inventory-'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  return root;
}

it('refuses derivatives whose off-lock source rights cannot be verified', () => {
  const bytes = new TextEncoder().encode('game-owned sheet');
  const asset = {
    id: 't3:lantern/art/sheet',
    path: 'art/sheet.png',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    source: 'vendored' as const,
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: null,
    },
    credit: {
      pack: 'game',
      title: 'Sheet',
      licenseSource: 'game',
      attribution: 'none',
      source: { label: 'derived from fixture' },
    },
    derived_from: ['t1:fixture/item@1'],
    added: '2026-12-15',
  };
  expect(() =>
    renderStandaloneTemplate({ ...ctx, assets: [asset], vendoredFiles: [{ path: asset.path, content: bytes }] }),
  ).toThrow(/source rights/i);
});

it.each(['generated', 'agent-generated', 'upstream', 'derived from fixture'])(
  'records a vendored asset with %s provenance',
  async (source) => {
    const bytes = new TextEncoder().encode('game-owned sheet');
    const asset = {
      id: 't3:lantern/art/sheet.png',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      path: 'art/sheet.png',
      source: 'vendored' as const,
      license: 'CC0-1.0',
      rights: {
        uses: ['in-game' as const],
        audience: 'public' as const,
        redistribution: 'free' as const,
        attribution: null,
      },
      credit: {
        pack: 'lantern',
        title: 'Lantern artwork',
        licenseSource: 'game',
        attribution: 'none required',
        source: { label: source },
      },
      ...(source.startsWith('derived from ') ? { derived_from: [sourceId] } : {}),
      added: '2026-12-15',
    };
    const templateCtx = {
      ...ctx,
      libraryVerification: await verifyLibraryHashes(inventory(), new Set([asset.sha256]), new Set([bytes.length])),
      verifiedSources: await verifiedAssetSources(libraryFixture, [sourceId]),
    };
    const result = renderStandaloneTemplate({
      ...templateCtx,
      assets: [asset],
      vendoredFiles: [{ path: asset.path, content: bytes }],
    });
    const lock = result.files.find((file) => file.path === 'assets.lock.json')?.content;
    expect(typeof lock).toBe('string');
    expect(JSON.parse(lock as string).assets).toEqual([asset]);
    expect(result.files.find((file) => file.path === asset.path)).toEqual({ path: asset.path, content: bytes });
    const restricted = {
      ...asset,
      id: 't3:lantern/a',
      source: 'blob' as const,
      rights: { ...asset.rights, redistribution: 'in-build' as const },
    };
    expect(() =>
      renderStandaloneTemplate({
        ...templateCtx,
        assets: [restricted, asset],
        vendoredFiles: [{ path: asset.path, content: bytes }],
      }),
    ).toThrow(/restricted/i);
    expect(() => renderStandaloneTemplate({ ...templateCtx, assets: [asset] })).toThrow(/missing/i);
    expect(() =>
      renderStandaloneTemplate({
        ...templateCtx,
        assets: [asset],
        vendoredFiles: [{ path: asset.path, content: 'wrong' }],
      }),
    ).toThrow(/sha256/i);
    expect(() =>
      renderStandaloneTemplate({
        ...templateCtx,
        assets: [{ ...asset, path: 'src' }],
        vendoredFiles: [{ path: 'src', content: bytes }],
      }),
    ).toThrow(/collides/i);
    const sibling = { ...asset, id: `${asset.id}-backup`, path: `${asset.path}-backup` };
    const nested = { ...asset, id: `${asset.id}/inside`, path: `${asset.path}/inside` };
    expect(() =>
      renderStandaloneTemplate({
        ...templateCtx,
        assets: [asset, sibling, nested],
        vendoredFiles: [
          { path: asset.path, content: bytes },
          { path: sibling.path, content: bytes },
          { path: nested.path, content: bytes },
        ],
      }),
    ).toThrow(/collides/i);
    expect(() =>
      renderStandaloneTemplate({
        ...templateCtx,
        assets: [{ ...asset, id: 't1:pack/art/sheet@1', source: 'library' }],
      }),
    ).toThrow();
    expect(() => renderStandaloneTemplate({ ...templateCtx, assets: [{ ...asset, credit: undefined }] })).toThrow();
    expect(() =>
      renderStandaloneTemplate({
        ...templateCtx,
        assets: [{ ...asset, rights: { ...asset.rights, redistribution: 'none' } }],
      }),
    ).toThrow();
  },
);

it('refuses library bytes and missing inventory evidence before emitting files', async () => {
  const bytes = new TextEncoder().encode('library payload');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const asset = {
    id: 't3:lantern/art/file',
    path: 'art/file.png',
    sha256,
    source: 'vendored' as const,
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: null,
    },
    credit: {
      pack: 'game',
      title: 'Art',
      licenseSource: 'game',
      attribution: 'none',
      source: { label: 'generated' },
    },
    added: '2026-12-15',
  };
  const input = { ...ctx, assets: [asset], vendoredFiles: [{ path: asset.path, content: bytes }] };
  expect(() => renderStandaloneTemplate(input)).toThrow(/library verification/i);
  const root = inventory();
  const extracted = join(root, 'packs/fixture/1/extracted');
  mkdirSync(extracted, { recursive: true });
  writeFileSync(join(extracted, 'pack.json'), bytes);
  const libraryVerification = await verifyLibraryHashes(root, new Set([sha256]), new Set([bytes.length]));
  expect(() => renderStandaloneTemplate({ ...input, libraryVerification })).toThrow(/library asset/i);
  const wrongSize = await verifyLibraryHashes(root, new Set([sha256]), new Set([bytes.length + 1]));
  expect(() => renderStandaloneTemplate({ ...input, libraryVerification: wrongSize })).toThrow(/library verification/i);
});

it('refuses oversized individual files and aggregate snapshots', () => {
  const asset = {
    id: 't3:lantern/art/file',
    path: 'art/file.bin',
    sha256: '0'.repeat(64),
    source: 'vendored' as const,
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: null,
    },
    credit: {
      pack: 'game',
      title: 'Art',
      licenseSource: 'game',
      attribution: 'none',
      source: { label: 'generated' },
    },
    added: '2026-12-15',
  };
  expect(() =>
    renderStandaloneTemplate({
      ...ctx,
      assets: [asset],
      vendoredFiles: [{ path: asset.path, content: new Uint8Array(25 * 1024 * 1024 + 1) }],
    }),
  ).toThrow(/25 MiB/);
  const files = [1, 2, 3].map((number) => ({ path: `art/${number}.bin`, content: new Uint8Array(22 * 1024 * 1024) }));
  const assets = files.map((file, index) => ({ ...asset, id: `t3:lantern/art/${index}`, path: file.path }));
  expect(() => renderStandaloneTemplate({ ...ctx, assets, vendoredFiles: files })).toThrow(/64 MiB/);
});
