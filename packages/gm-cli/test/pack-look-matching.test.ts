import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildIndex } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { discoverPacks } from '../src/packs/discovery.js';
import { gm, library, tempDir } from './helpers.js';

it('uses approved pack membership instead of historical family tags', async () => {
  const index = await buildIndex(library());
  const card = index.collections['t1:kenney-mini-dungeon@2.0']!;
  card.resolved.style_family = 'simple-low-poly';
  expect(discoverPacks(index, { style: 'chunky-low-poly' })).toContain(card);
  expect(discoverPacks(index, { style: 'detailed-low-poly' })).not.toContain(card);
  expect(discoverPacks(index, { style: 'pixel-art' })).not.toContain(card);
});

it('finds an unregistered pack with its top-level imported look metadata', async () => {
  const index = await buildIndex(library());
  const source = index.collections['t1:kenney-mini-dungeon@2.0']!;
  const card = {
    ...source,
    id: 't1:unregistered-stylized-pack@1',
    style_family: 'stylized-3d' as const,
    resolved: { ...source.resolved, style_family: undefined },
  };
  index.collections[card.id] = card;
  expect(discoverPacks(index, { style: 'stylized-3d' })).toContain(card);
});

it('finds historical unregistered Isometric imports that only recorded the drawn view', async () => {
  const index = await buildIndex(library());
  const source = index.collections['t1:kenney-mini-dungeon@2.0']!;
  const card = {
    ...source,
    id: 't1:unregistered-isometric-pack@1',
    style_family: undefined,
    collection_info: { ...source.collection_info!, drawn_view: 'iso' as const },
    resolved: { ...source.resolved, style_family: undefined },
  };
  index.collections[card.id] = card;
  expect(discoverPacks(index, { style: 'isometric-2d' })).toContain(card);
});

it('reimports a pack with its legacy family metadata after selecting the current look', async () => {
  const root = tempDir('pack-look-reimport-');
  const input = join(root, 'input');
  await mkdir(input);
  await writeFile(join(input, 'tavern.unity'), 'scene data');
  const args = ['packs', 'import', input, '--id', 'test-tavern', '--version', '1', '--style', 'detailed-low-poly'];
  const options = { env: { OGM_ASSETS_ROOT: root } };
  const first = await gm(args, options);
  expect(first.code, first.err.join('\n')).toBe(0);
  const path = join(root, 'packs/test-tavern/collection.card.json');
  const card = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...card, style_family: 'simple-low-poly' }));
  const reimported = await gm(args, options);
  expect(reimported.code, reimported.err.join('\n')).toBe(0);
});
