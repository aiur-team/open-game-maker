import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AssetCard } from '@ogm/contracts';

/** Give each synthetic sprite a real collection so rights can be inherited safely. */
export function addCollection(root: string, pack: string): void {
  const collection = JSON.parse(
    readFileSync(join(root, 'packs', 'kenney-mini-dungeon', 'collection.card.json'), 'utf8'),
  ) as AssetCard;
  const directory = join(root, 'packs', pack);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'collection.card.json'),
    JSON.stringify({
      ...collection,
      id: `t1:${pack}@1.0`,
      title: pack,
      describe: { ...collection.describe, description: `Synthetic ${pack} collection` },
    }),
  );
}

export function addSmallScaleCard(root: string, pack: string, title: string, action?: string): string {
  type FixtureCard = {
    describe: Record<string, unknown>;
    source: { files: Array<Record<string, unknown>>; [key: string]: unknown };
    sprite: Record<string, unknown>;
    [key: string]: unknown;
  };
  const fixture = JSON.parse(
    readFileSync(join(root, 'packs', 'kenney-tiny-dungeon', 'cards', 'tiles', 'tile-0097.card.json'), 'utf8'),
  ) as FixtureCard;
  addCollection(root, pack);
  const id = `t1:${pack}/characters/${title.toLowerCase().replaceAll(' ', '-')}@1.0`;
  const card = {
    ...fixture,
    id,
    title,
    collection: `t1:${pack}@1.0`,
    describe: {
      ...fixture.describe,
      description: 'Vendor sprite character action sheet.',
      objects: ['sprite'],
      style_family: 'isometric-2d',
      set: 'smallscaleint',
    },
    source: { ...fixture.source, files: [{ ...fixture.source.files[0], path: `Sprites/${title}.png` }] },
    sprite: { ...fixture.sprite, ...(action ? { animations: [{ name: action, frames: [0, 1] }] } : {}) },
  };
  const path = join(
    root,
    'packs',
    pack,
    'cards',
    'characters',
    `${title.toLowerCase().replaceAll(' ', '-')}.card.json`,
  );
  mkdirSync(join(root, 'packs', pack, 'cards', 'characters'), { recursive: true });
  writeFileSync(path, JSON.stringify(card));
  rmSync(join(root, 'index', 'cards.index.json'), { force: true });
  return id;
}
