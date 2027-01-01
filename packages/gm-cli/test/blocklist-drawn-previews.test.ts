import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm } from './helpers.js';
import { ANNUAL, put, rightsLibrary } from './library-rights.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

it('lists the drawn previews of a private pack, whether or not a card names them', async () => {
  const root = rightsLibrary();
  // A file without a card finds its picture by name (#3455), so no card can lead the command to it.
  const drawn = 'packs/sidetrax-pack-60-battle/thumbnails/file-000000000000000000000000.png';
  const named = 'packs/sidetrax-pack-60-battle/thumbnails/war-drums.png';
  put(root, drawn, 'private drawing');
  put(root, named, 'private named drawing');
  put(root, 'packs/kenney-mini-dungeon/thumbnails/wall.png', 'cc0 drawing');
  const cardPath = join(root, ANNUAL, 'cards/example-dungeon-01.card.json');
  const card = JSON.parse(readFileSync(cardPath, 'utf8'));
  writeFileSync(cardPath, JSON.stringify({ ...card, previews: { ...card.previews, sheet: named } }));

  const { code, out } = await gm(['packs', 'blocklist', '--json'], { env: { OGM_ASSETS_ROOT: root } });
  expect(code).toBe(0);
  const lines = readFileSync(join(root, 'private/blocklist/redistribution-none.txt'), 'utf8').trimEnd().split('\n');
  expect(lines).toContain(`${sha('private drawing')}  15  ${drawn}`);
  expect(lines).toContain(`${sha('private named drawing')}  21  ${named}`);
  expect(lines.filter((line) => line.startsWith(sha('cc0 drawing')))).toEqual([]);
  // The card and the folder lead to the same picture; it counts once.
  const { files, manifest_lines } = JSON.parse(out[0]!);
  expect(files + manifest_lines).toBe(lines.length);
});
