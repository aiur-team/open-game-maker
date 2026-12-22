import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AssetsLock } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { preparedLibrary, SYNTY } from './assets-fixture.js';
import { gm, library, tempDir } from './helpers.js';
import { makeSource } from './new-fixture.js';
import { card, entry, LOCK } from './rules-fixture.js';
import { refusalsForUse } from '../src/rules.js';

it('records the current look in new locks and refreshes assets in old Simple low poly locks', async () => {
  const cwd = tempDir();
  const path = join(cwd, 'assets.lock.json');
  const options = { cwd, env: { OGM_ASSETS_ROOT: preparedLibrary() } };
  const added = await gm(['assets', 'use', SYNTY, '--family', 'simple-low-poly', '--pov', 'iso'], options);
  expect(added.code, added.err.join('\n')).toBe(0);
  const lock = JSON.parse(readFileSync(path, 'utf8')) as AssetsLock;
  expect(lock.family).toBe('detailed-low-poly');

  writeFileSync(path, JSON.stringify({ ...lock, family: 'simple-low-poly' }));
  const found = await gm(['assets', 'search', 'torch', '--family', 'detailed-low-poly'], options);
  expect(found.code, found.err.join('\n')).toBe(0);
  expect(found.out.some((row) => row.includes(SYNTY))).toBe(true);
  const refreshed = await gm(['assets', 'use', '--refresh'], options);
  expect(refreshed.code, refreshed.err.join('\n')).toBe(0);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ assets: [{ id: SYNTY }] });
});

it('accepts current curated family tags and keeps a previously locked pack usable', () => {
  const historical = card({
    id: 't1:smallscaleint-2d-character-knight/knight@1',
    resolved: { ...card().resolved, style_family: 'pixel-art' },
  });
  const pixelLock: AssetsLock = { ...LOCK, family: 'pixel-art' };
  expect(refusalsForUse(historical, pixelLock, { placeholder: false }).map(({ rule }) => rule)).toEqual([
    'family-mismatch',
  ]);
  expect(refusalsForUse(historical, { ...LOCK, family: 'isometric-2d' }, { placeholder: false })).toEqual([]);
  expect(
    refusalsForUse(historical, { ...pixelLock, assets: [entry({ id: historical.id })] }, { placeholder: false }),
  ).toEqual([]);
});

it('keeps the old Realistic 3D compatibility set pinned after Glimvale moves to Stylized 3D', async () => {
  const root = library();
  const cwd = tempDir();
  const original = 'kenney-mini-dungeon';
  const source = join(root, 'packs', original);
  const collection = readFileSync(join(source, 'collection.card.json'), 'utf8');
  const asset = readFileSync(join(source, 'cards/character-orc.card.json'), 'utf8');
  for (const pack of ['hivemind-glimvale', 'leartes-stylized-ancient-athens', 'hivemind-castle-dungeon']) {
    const folder = join(root, 'packs', pack);
    mkdirSync(join(folder, 'cards'), { recursive: true });
    writeFileSync(
      join(folder, 'collection.card.json'),
      collection.replaceAll(original, pack).replaceAll('chunky-low-poly', 'photoreal'),
    );
    writeFileSync(join(folder, 'cards/character-orc.card.json'), asset.replaceAll(original, pack));
  }
  writeFileSync(
    join(cwd, 'assets.lock.json'),
    JSON.stringify({ version: 1, family: 'photoreal', assets: [{ id: 't1:hivemind-glimvale/character-orc@2.0' }] }),
  );
  const result = await gm(['assets', 'search', 'orc'], { cwd, env: { OGM_ASSETS_ROOT: root } });
  expect(result.code, result.err.join('\n')).toBe(0);
  const ids = result.out.map((row) => row.split(' ')[0]);
  expect(ids).toContain('t1:hivemind-glimvale/character-orc@2.0');
  expect(ids).toContain('t1:leartes-stylized-ancient-athens/character-orc@2.0');
  expect(ids).not.toContain('t1:hivemind-castle-dungeon/character-orc@2.0');

  const sibling = card({
    id: 't1:leartes-stylized-ancient-athens/character-orc@2.0',
    resolved: { ...card().resolved, style_family: 'stylized-3d' },
  });
  const oldLock: AssetsLock = {
    ...LOCK,
    family: 'photoreal',
    assets: [entry({ id: 't1:hivemind-glimvale/character-orc@2.0' })],
  };
  expect(refusalsForUse(sibling, oldLock, { placeholder: false })).toEqual([]);
  const freshLock = { ...oldLock, assets: [] };
  expect(refusalsForUse(sibling, freshLock, { placeholder: false }).map(({ rule }) => rule)).toEqual([
    'family-mismatch',
  ]);
});

it.each([
  ['stylized-3d', 'stylized-3d'],
  ['simple-low-poly', 'detailed-low-poly'],
])('records the canonical family when scaffolding %s', async (requested, saved) => {
  const { cwd, pack } = makeSource();
  const result = await gm(['new', 'game-2d', 'new-look', '--family', requested], { cwd, env: { GM_SKILLS_DIR: pack } });
  expect(result.code, result.err.join('\n')).toBe(0);
  expect(JSON.parse(readFileSync(join(cwd, 'games/new-look/gm.lock.json'), 'utf8'))).toMatchObject({ family: saved });
});
