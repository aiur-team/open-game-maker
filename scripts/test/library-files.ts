import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fixtureAssetInventory } from './fixture-asset-inventory.js';

const fixture = fileURLToPath(new URL('../../packages/asset-cards/test/fixtures/library/', import.meta.url));
const cards = {
  free: { pack: 'kenney-mini-dungeon', version: '2.0', card: 'wall' },
  paid: { pack: 'synty-polygon-goblin-war-camp', version: 'v3', card: 'buildings/sm-bld-prop-torch-01' },
} as const;

/** Fills `root` with the small fixture library, in which its CC0 or its paid card holds exactly these made-up bytes. */
export function libraryHolding(root: string, content: string, kind: keyof typeof cards, status?: string): string {
  if (!existsSync(join(root, 'packs'))) cpSync(fixture, root, { recursive: true });
  const { pack, version, card } = cards[kind];
  const path = join(root, 'packs', pack, 'cards', `${card}.card.json`);
  const value = JSON.parse(readFileSync(path, 'utf8')) as { source: { files: { path: string }[] } };
  const file = value.source.files[0]!;
  const sha256 = `sha256:${createHash('sha256').update(content).digest('hex')}`;
  const source = { files: [{ ...file, sha256, bytes: Buffer.byteLength(content) }], content_hash: sha256 };
  writeFileSync(path, JSON.stringify({ ...value, ...(status ? { status } : {}), source }));
  const extracted = join(root, 'packs', pack, version, 'extracted', file.path);
  mkdirSync(dirname(extracted), { recursive: true });
  writeFileSync(extracted, content);
  fixtureAssetInventory(root);
  return root;
}
