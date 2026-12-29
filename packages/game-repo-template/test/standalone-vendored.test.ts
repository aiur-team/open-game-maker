import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';
import {
  createLibraryInventory,
  parseLibraryInventory,
  verifiedAssetSources,
  verifyLibraryHashes,
  verifyLibraryInventory,
} from '@ogm/asset-cards';

import { fixtureAssetInventory } from '../../../scripts/test/fixture-asset-inventory.js';
import { KIT_ASSET, addKitPack } from '../../../scripts/test/kit-pack.js';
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
const bytes = 'game-owned bytes';
const sha256 = createHash('sha256').update(bytes).digest('hex');
const sample = {
  id: 't3:lantern/art/owned',
  path: 'art/owned.woff2',
  sha256,
  source: 'vendored' as const,
  license: 'CC0-1.0',
  rights: {
    uses: ['in-game' as const],
    audience: 'public' as const,
    redistribution: 'free' as const,
    attribution: null,
  },
  credit: { pack: 'game', title: 'Art', licenseSource: 'game', attribution: 'none', source: { label: 'generated' } },
  added: '2026-12-15',
};

function inventory(): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-template-inventory-'));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  return root;
}

function library(): string {
  const root = mkdtempSync(join(tmpdir(), 'ogm-template-library-'));
  cpSync(libraryFixture, root, { recursive: true });
  fixtureAssetInventory(root);
  return root;
}

function hostProof(root: string, text: string) {
  return verifyLibraryInventory(root, parseLibraryInventory(text));
}

it('includes the verified inventory in a standalone game with vendored assets', async () => {
  const root = inventory();
  const inventoryText = await createLibraryInventory(root, []);
  const libraryVerification = await verifyLibraryHashes(root, new Set([sha256]), new Set([bytes.length]));
  const result = renderStandaloneTemplate({
    ...ctx,
    assets: [sample],
    vendoredFiles: [{ path: sample.path, content: bytes }],
    libraryVerification,
    inventoryText,
    inventoryVerification: await hostProof(root, inventoryText),
  });
  expect(result.files.find((file) => file.path === 'assets.inventory.json')).toEqual({
    path: 'assets.inventory.json',
    content: inventoryText,
  });
});

it('requires host verification of the entire inventory before emitting vendored files', async () => {
  const root = inventory();
  const inventoryText = await createLibraryInventory(root, []);
  const libraryVerification = await verifyLibraryHashes(root, new Set([sha256]), new Set([bytes.length]));
  expect(() =>
    renderStandaloneTemplate({
      ...ctx,
      assets: [sample],
      vendoredFiles: [{ path: sample.path, content: bytes }],
      libraryVerification,
      inventoryText,
    }),
  ).toThrow(/host inventory verification/i);
  const inventoryVerification = await hostProof(root, inventoryText);
  const other = inventory();
  addKitPack(other);
  const differentInventory = await createLibraryInventory(other, [], { assetIds: [KIT_ASSET] });
  const input = {
    ...ctx,
    assets: [sample],
    vendoredFiles: [{ path: sample.path, content: bytes }],
    libraryVerification,
    inventoryText,
    inventoryVerification,
  };
  expect(() => renderStandaloneTemplate({ ...input, inventoryText: differentInventory })).toThrow(
    /host inventory verification/i,
  );
  expect(() =>
    renderStandaloneTemplate({ ...input, inventoryVerification: { sha256: inventoryVerification.sha256 } }),
  ).toThrow(/host inventory verification/i);
});

it('refuses missing, malformed, or contradictory offline inventories even with a host proof', async () => {
  const host = inventory();
  const libraryVerification = await verifyLibraryHashes(host, new Set([sha256]), new Set([bytes.length]));
  const input = {
    ...ctx,
    assets: [sample],
    vendoredFiles: [{ path: sample.path, content: bytes }],
    libraryVerification,
  };
  expect(() => renderStandaloneTemplate(input)).toThrow(/inventory/i);
  expect(() => renderStandaloneTemplate({ ...input, inventoryText: '{invalid' })).toThrow(/inventory/i);
  const other = inventory();
  addKitPack(other, bytes);
  const inventoryText = await createLibraryInventory(other, [], { assetIds: [KIT_ASSET] });
  const inventoryVerification = await hostProof(other, inventoryText);
  expect(() => renderStandaloneTemplate({ ...input, inventoryText, inventoryVerification })).toThrow(/library asset/i);
});

it('requires the snapshot to contain source rights even when current host cards prove them', async () => {
  const root = library();
  const asset = {
    ...sample,
    derived_from: [sourceId],
    credit: { ...sample.credit, source: { label: 'derived from fixture' } },
  };
  const libraryVerification = await verifyLibraryHashes(root, new Set([sha256]), new Set([bytes.length]));
  const verifiedSources = await verifiedAssetSources(root, [sourceId]);
  const input = {
    ...ctx,
    assets: [asset],
    vendoredFiles: [{ path: asset.path, content: bytes }],
    libraryVerification,
    verifiedSources,
  };
  for (const [assetIds, refusal] of [
    [[sourceId], /source rights/i],
    [[], /does not cover kenney-mini-dungeon/],
  ] as const) {
    const inventoryText = await createLibraryInventory(root, [], { assetIds });
    const inventoryVerification = await hostProof(root, inventoryText);
    expect(() => renderStandaloneTemplate({ ...input, inventoryText, inventoryVerification })).toThrow(refusal);
  }
});

it('refuses snapshot source rights that differ from the independently verified host', async () => {
  const root = library();
  const asset = {
    ...sample,
    derived_from: [sourceId],
    credit: { ...sample.credit, source: { label: 'derived from fixture' } },
  };
  const inventoryText = await createLibraryInventory(root, [sourceId]);
  const inventoryVerification = await hostProof(root, inventoryText);
  const path = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
  const card = JSON.parse(readFileSync(path, 'utf8'));
  card.rights.uses = card.rights.uses.filter((use: string) => use !== 'placeholder');
  card.rights.basis[0].uses = card.rights.basis[0].uses.filter((use: string) => use !== 'placeholder');
  writeFileSync(path, JSON.stringify(card));
  const libraryVerification = await verifyLibraryHashes(root, new Set([sha256]), new Set([bytes.length]));
  const verifiedSources = await verifiedAssetSources(root, [sourceId]);
  expect(verifiedSources.has(sourceId)).toBe(true);
  expect(() =>
    renderStandaloneTemplate({
      ...ctx,
      assets: [asset],
      vendoredFiles: [{ path: asset.path, content: bytes }],
      libraryVerification,
      verifiedSources,
      inventoryText,
      inventoryVerification,
    }),
  ).toThrow(/source rights mismatch/i);
});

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
    const root = library();
    const inventoryText = await createLibraryInventory(root, asset.derived_from ?? []);
    const templateCtx = {
      ...ctx,
      libraryVerification: await verifyLibraryHashes(root, new Set([asset.sha256]), new Set([bytes.length])),
      verifiedSources: await verifiedAssetSources(root, [sourceId]),
      inventoryText,
      inventoryVerification: await hostProof(root, inventoryText),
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
  const wrongSize = await verifyLibraryHashes(inventory(), new Set([sha256]), new Set([bytes.length + 1]));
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
