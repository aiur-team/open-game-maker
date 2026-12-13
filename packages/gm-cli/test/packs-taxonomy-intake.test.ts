import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AssetCard } from '@ogm/contracts';
import { expect, it } from 'vitest';
import { publishCards, refreshPublishedTaxonomy } from '../src/packs/importer-publish.js';
import { packMetadata } from '../src/packs/pack-metadata.js';

it('does not publish a perspective as a newly imported style family', () => {
  const metadata = packMetadata({
    id: 'smallscaleint-2d-character-knight',
    title: 'Knight',
    top: 'packs',
    version: '1',
    items: [{ kind: 'sprite', path: 'sprite.png' }],
    sceneSources: [],
    prefabSources: [],
  });
  expect(metadata.style_family).toBeUndefined();
  expect(metadata.cameras).toContain('isometric');
});

it('writes an ID-based taxonomy assignment when intake publishes cards', async () => {
  const root = await mkdtemp(join(tmpdir(), 'intake-taxonomy-'));
  const fixture = fileURLToPath(
    new URL('../../asset-cards/test/fixtures/library/packs/kenney-mini-dungeon/', import.meta.url),
  );
  try {
    const collection = JSON.parse(await readFile(join(fixture, 'collection.card.json'), 'utf8')) as AssetCard;
    const card = JSON.parse(await readFile(join(fixture, 'cards/character-orc.card.json'), 'utf8')) as AssetCard;
    const writeJson = async (path: string, value: unknown) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify(value));
    };
    await publishCards(root, { collection, assets: [card], validationErrors: [] }, writeJson);
    const result = JSON.parse(await readFile(join(root, 'taxonomy.v1.json'), 'utf8'));
    expect(result).toMatchObject({
      version: 1,
      source: expect.stringMatching(/^[a-f0-9]{64}$/),
      assets: [{ id: card.id, pack: 'kenney-mini-dungeon', type: 'visual', look: 'low-poly' }],
    });
    const nested = { ...card, id: card.id.replace('character-orc', 'nested-orc') };
    await writeJson(join(root, 'cards', 'nested', 'orc.card.json'), nested);
    await refreshPublishedTaxonomy(root, collection, writeJson);
    const refreshed = JSON.parse(await readFile(join(root, 'taxonomy.v1.json'), 'utf8'));
    expect(refreshed.assets.map((asset: { id: string }) => asset.id).sort()).toEqual([card.id, nested.id].sort());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
