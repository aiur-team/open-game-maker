import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CATALOG_SNAPSHOT_PATH } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { gm, library } from './helpers.js';

const ORC = 't1:kenney-mini-dungeon/character-orc@2.0';

it('gm packs index writes the catalogue search snapshot that gm assets search reads', async () => {
  const root = library();
  const packs = readdirSync(join(root, 'packs')).map((id) => ({ id, title: id }));
  writeFileSync(join(root, 'catalog.json'), JSON.stringify({ packs }));
  const env = { OGM_ASSETS_ROOT: root };
  expect((await gm(['packs', 'index'], { env })).code).toBe(0);
  expect(existsSync(join(root, CATALOG_SNAPSHOT_PATH))).toBe(true);
  const search = await gm(['assets', 'search', 'orc'], { env });
  expect(search.code).toBe(0);
  expect(search.out[0]?.startsWith(ORC)).toBe(true);
}, 60_000);
