import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifiedAssetSources, verifiedProvenanceSources } from '@ogm/asset-cards';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { gm, library } from './helpers.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const json = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(repo, 'packages/contracts/fixtures/cards', name), 'utf8')) as Record<string, any>;
const ID = 't1:example-generated/rock@1';
const REFERENCE = 't1:kenney-mini-dungeon/character-orc@2.0';

/** Promote one approved Sprite Forge round whose recipe names a reference card its card omits. */
async function promotedRender(): Promise<string> {
  const root = library();
  const png = await sharp({ create: { width: 1, height: 1, channels: 4, background: '#808080' } })
    .png()
    .toBuffer();
  const raw = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const dir = join(root, 'round');
  mkdirSync(dir);
  const rig = readFileSync(join(repo, 'skills/gm-sprite-forge/scripts/blender_iso_rig.py'));
  json(join(dir, 'recipe.json'), {
    schema: 'ogm.sprite-recipe/1',
    set: 'example-generated',
    slug: 'rock',
    version: '1',
    scene: 'rock',
    seed: 3,
    parameters: { samples: 1, shape: 1 },
    views: 'N',
    output: 'rock_N.png',
    output_sha256: hash(png),
    pixel_sha256: createHash('sha256').update(`${raw.info.width}x${raw.info.height}:`).update(raw.data).digest('hex'),
    rig_sha256: hash(rig),
    blender_version: 'Blender 4.3.2',
    derived_from: [],
    agent: { backend: 'codex', model: 'test', effort: 'high' },
    skills: [{ name: 'gm-sprite-forge', version: '1' }],
    tools: [{ name: 'Blender', version: '4.3.2' }],
    scores: {},
    ticket: 1036,
    created_at: '2026-11-20T00:00:00Z',
    approved_by_creator: true,
    ai_generated: true,
    verdict_quote: 'Matches',
    materials: {},
    reference_card_ids: [REFERENCE],
    prompt: null,
  });
  writeFileSync(join(dir, 'rock_N.png'), png);
  const collection = fixture('collection-kenney-mini-dungeon.json');
  collection.id = 't1:example-generated@1';
  delete collection.collection_info.pack_manifest;
  const asset = fixture('sprite-kenney-tiny-dungeon-knight.json');
  asset.id = ID;
  asset.collection = collection.id;
  json(join(dir, 'collection.card.json'), collection);
  json(join(dir, 'asset.card.json'), asset);
  const result = await gm(['sprite-forge', 'promote', dir], { env: { OGM_ASSETS_ROOT: root } });
  expect(result.code, result.err.join('\n')).toBe(0);
  return root;
}

it('verifies a 3D render through its recipe lineage instead of skipping it, and only while the recipe matches', async () => {
  const root = await promotedRender();
  // The inventory path still skips 3D renders; only the provenance path replaces the skip.
  expect((await verifiedAssetSources(root, [ID])).has(ID)).toBe(false);

  const verified = await verifiedProvenanceSources(root, [ID]);
  expect(verified.get(ID)?.derived_from).toContain(REFERENCE);
  expect(verified.get(ID)?.files.find((file) => file.path === 'rock/rock_N.png')?.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(verified.has(REFERENCE)).toBe(true);

  const recipePath = join(root, 'sets/example-generated/1/extracted/rock/recipe.json');
  const recipe = JSON.parse(readFileSync(recipePath, 'utf8'));
  json(recipePath, { ...recipe, output_sha256: 'f'.repeat(64) });
  expect((await verifiedProvenanceSources(root, [ID])).has(ID)).toBe(false);
}, 120_000);
