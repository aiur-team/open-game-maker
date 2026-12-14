import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { inventory } from '../../../scripts/assets/version-watch/inventory.js';

let root = '';
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

it('inventories manifests and records missing product links without inventing one', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  await mkdir(join(root, 'first'));
  await mkdir(join(root, 'second'));
  await writeFile(
    join(root, 'first', 'pack.json'),
    JSON.stringify({
      id: 'first',
      title: 'First',
      current: '2',
      versions: { '2': { source: { official: 'https://example.com/first' } } },
    }),
  );
  await writeFile(join(root, 'second', 'pack.json'), JSON.stringify({ id: 'second', title: 'Second' }));
  expect(await inventory(root)).toEqual([
    {
      id: 'first',
      title: 'First',
      folder: 'first',
      ownedVersion: '2',
      store: null,
      productUrl: 'https://example.com/first',
    },
    { id: 'second', title: 'Second', folder: 'second', ownedVersion: null, store: null, productUrl: null },
  ]);
});

it('uses researched store pages only for installed packs, preserving explicit manifest pages', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  await mkdir(join(root, 'kaykit-mixed-bag'));
  await mkdir(join(root, 'kenney-mini-market'));
  await mkdir(join(root, 'kaykit-adventurers'));
  await writeFile(join(root, 'kaykit-mixed-bag', 'pack.json'), JSON.stringify({ id: 'kaykit-mixed-bag' }));
  await writeFile(join(root, 'kenney-mini-market', 'pack.json'), JSON.stringify({ id: 'kenney-mini-market' }));
  await writeFile(
    join(root, 'kaykit-adventurers', 'pack.json'),
    JSON.stringify({ id: 'kaykit-adventurers', source: { url: 'https://example.com/custom' } }),
  );
  const packs = await inventory(root);
  expect(packs).toHaveLength(3);
  expect(packs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'kaykit-mixed-bag',
        productUrl: 'https://kaylousberg.itch.io/mixed-bag-1',
        store: 'itch',
      }),
      expect.objectContaining({
        id: 'kenney-mini-market',
        productUrl: 'https://kenney.nl/assets/mini-shop',
        store: 'kenney',
      }),
      expect.objectContaining({ id: 'kaykit-adventurers', productUrl: 'https://example.com/custom' }),
    ]),
  );
});

it('includes owned bundles from their private manifests', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  const packs = join(root, 'packs');
  const bundles = join(root, 'bundles');
  await mkdir(packs);
  await mkdir(join(bundles, 'kaykit-complete', '7'), { recursive: true });
  await writeFile(
    join(bundles, 'kaykit-complete', '7', 'bundle.json'),
    JSON.stringify({ id: 'kaykit-complete', version: '7' }),
  );
  expect(await inventory(packs, bundles)).toMatchObject([{ id: 'kaykit-complete', ownedVersion: '7', store: 'itch' }]);
});

it('lists vendor inspiration collections without inventing a product version', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  const packs = join(root, 'packs');
  const inspiration = join(root, 'inspiration');
  await mkdir(packs);
  await mkdir(join(inspiration, 'profantasy-cc3'), { recursive: true });
  await writeFile(
    join(inspiration, 'profantasy-cc3', 'collection.card.json'),
    JSON.stringify({ title: 'Maps', collection_info: { vendor: 'profantasy', version: 'v1', origin: 'vendor-pack' } }),
  );
  expect(await inventory(packs, undefined, inspiration)).toMatchObject([
    { id: 'profantasy-cc3', ownedVersion: null, store: 'profantasy', productUrl: null },
  ]);
});

it('keeps the newest comparable bundle version and reports damaged pack metadata', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  const packs = join(root, 'packs');
  const bundles = join(root, 'bundles');
  await mkdir(join(packs, 'broken'), { recursive: true });
  await writeFile(join(packs, 'broken', 'pack.json'), '{');
  for (const version of ['7', '8']) {
    await mkdir(join(bundles, 'kaykit-complete', version), { recursive: true });
    await writeFile(
      join(bundles, 'kaykit-complete', version, 'bundle.json'),
      JSON.stringify({ id: 'kaykit-complete', version }),
    );
  }
  expect(await inventory(packs, bundles)).toMatchObject([
    { id: 'broken', productUrl: null, ownedVersion: null },
    { id: 'kaykit-complete', ownedVersion: '8' },
  ]);
});

it('adds uninstalled Unity products only when the private library records the redeemed bundle', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  await mkdir(join(root, 'hivemind-medieval-kingdom'));
  const manifest = join(root, 'hivemind-medieval-kingdom', 'pack.json');
  const metadata = {
    id: 'hivemind-medieval-kingdom',
    source: { product: '268667', via: "Humble World Builder's Mega Bundle; Unity voucher redeemed" },
  };
  await writeFile(manifest, JSON.stringify(metadata));
  const entitled = await inventory(root);
  expect(entitled).toHaveLength(27);
  expect(entitled.filter((pack) => pack.folder === null)).toHaveLength(26);
  expect(entitled.some((pack) => pack.title === 'Duskbane: Modular Medieval Castle' && pack.productUrl === null)).toBe(
    true,
  );
  await writeFile(manifest, JSON.stringify({ id: metadata.id }));
  expect(await inventory(root)).toHaveLength(1);
});

it('adds uninstalled Cosmos products only when a private manifest records the redeemed bundle', async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-pack-watch-'));
  await mkdir(join(root, 'leartes-forgotten-echoes'));
  const manifest = join(root, 'leartes-forgotten-echoes', 'pack.json');
  await writeFile(
    manifest,
    JSON.stringify({
      id: 'leartes-forgotten-echoes',
      title: 'Leartes Forgotten Echoes',
      source: { via: 'The Ultimate Cyber November Game Dev Bundle; Cosmos codes redeemed' },
    }),
  );
  const entitled = await inventory(root);
  expect(entitled).toHaveLength(60);
  expect(entitled.filter((pack) => pack.title.includes('Forgotten Echoes'))).toHaveLength(1);
  expect(
    entitled.some((pack) => pack.title === 'Project Optimization Tool - POT V1.2' && pack.productUrl === null),
  ).toBe(true);
  await writeFile(manifest, JSON.stringify({ id: 'leartes-forgotten-echoes' }));
  expect(await inventory(root)).toHaveLength(1);
});
