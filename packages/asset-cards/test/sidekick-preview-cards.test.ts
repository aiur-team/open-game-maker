import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { buildPackIndex, loadCatalog } from '../src/index.js';
import { FIXTURE } from './helpers.js';

const PACK = 'synty-sidekick-goblin-fighters';
const VERSION = '1.0.4';
const SCRIPT = fileURLToPath(new URL('../../../scripts/assets/sidekick_preview_cards.py', import.meta.url));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=',
  'base64',
);

it('stages all catalogue file IDs before claiming the vendor directory with model cards', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sidekick-cards-'));
  try {
    const pack = join(root, 'packs', PACK);
    const source = join(pack, VERSION, 'extracted', 'Synty');
    const thumb = join(pack, 'thumbnails');
    const stage = join(root, 'stage');
    mkdirSync(source, { recursive: true });
    mkdirSync(thumb);
    writeFileSync(join(source, 'Goblin-Head.fbx'), 'model fixture');
    writeFileSync(join(source, 'Goblin-Arm.fbx'), 'another model fixture');
    writeFileSync(join(source, 'ColorMap.png'), PNG);
    writeFileSync(join(thumb, 'goblin-head.png'), PNG);
    const collection = JSON.parse(
      readFileSync(join(FIXTURE, 'packs/kenney-mini-dungeon/collection.card.json'), 'utf8'),
    );
    collection.id = `t1:${PACK}@${VERSION}`;
    collection.collection_info.version = VERSION;
    collection.collection_info.counts = { model: 2, texture: 1 };
    writeFileSync(join(pack, 'collection.card.json'), JSON.stringify(collection));
    writeFileSync(
      join(pack, 'pack.json'),
      JSON.stringify({ id: PACK, current: VERSION, versions: { [VERSION]: { file_types: { fbx: 2, png: 1 } } } }),
    );
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: PACK, title: 'Sidekick', version: VERSION }] }),
    );

    const before = await loadCatalog(root, await buildPackIndex(root, [PACK]));
    const ids = before.assets.filter((asset) => asset.cardType !== 'collection').map((asset) => asset.id);
    expect(ids).toHaveLength(3);
    expect(before.assets.filter((asset) => asset.kind === 'model' && asset.unindexed)).toHaveLength(2);

    const args = ['-I', SCRIPT, '--pack', pack, '--out', stage];
    // A partial render must not accidentally claim the rest of the vendor tree.
    expect(() => execFileSync('python3', args, { stdio: 'pipe' })).toThrow(/missing preview: Synty\/Goblin-Arm.fbx/);
    writeFileSync(join(thumb, 'goblin-arm.png'), PNG);
    execFileSync('python3', args);
    cpSync(join(stage, 'thumbnails'), thumb, { recursive: true });
    renameSync(join(stage, 'cards'), join(pack, 'cards'));

    const index = await buildPackIndex(root, [PACK]);
    expect(index.errors).toEqual([]);
    const after = await loadCatalog(root, index);
    const items = after.assets.filter((asset) => asset.cardType !== 'collection');
    expect(items.map((asset) => asset.id).sort()).toEqual(ids.sort());
    expect(items.filter((asset) => asset.kind === 'model')).toHaveLength(2);
    expect(items.filter((asset) => asset.kind === 'sprite')).toHaveLength(1);
    for (const item of items) {
      expect(item.unindexed).toBeUndefined();
      expect(item.previews.thumb).toBeDefined();
      const media = after.recovered.get(item.id)!;
      expect(readFileSync(join(root, media.previews.thumb!))).toEqual(PNG);
      expect(media.rights.uses).toContain('in-game');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
