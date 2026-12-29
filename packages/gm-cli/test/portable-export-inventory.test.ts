import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createLibraryInventory } from '@ogm/asset-cards';
import { expect, it } from 'vitest';

import { KIT_ASSET, addKitPack } from '../../../scripts/test/kit-pack.js';
import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';
import { portableFixture } from './portable-export-fixture.js';

it('exports a committed inventory and refuses changed, missing or mismatched snapshots', async () => {
  const { cwd } = await portableFixture();
  const check = (env: Record<string, string> = {}) =>
    gm(['export', '--profile', 'mini', '--out', join(cwd, 'bundle'), '--json'], { cwd, env });
  const valid = await check();
  expect(valid.code, valid.out.join('\n')).toBe(0);
  await rm(join(cwd, 'bundle'), { recursive: true });

  const inventory = join(cwd, 'assets.inventory.json');
  const committed = await readFile(inventory, 'utf8');
  await writeFile(inventory, `${committed}\n`);
  const uncommitted = await check();
  expect(uncommitted.code).toBe(1);
  expect(uncommitted.out.join('\n')).toContain('must match the committed HEAD');

  await rm(inventory);
  const missing = await check();
  expect(missing.code).toBe(1);
  expect(missing.out.join('\n')).toContain('assets.inventory.json is missing or invalid');

  const library = tempDir('portable-library-');
  const used = addKitPack(library);
  await writeFile(inventory, await createLibraryInventory(library, [], { assetIds: [KIT_ASSET] }));
  git(cwd, 'add', 'assets.inventory.json');
  git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'inventory');
  await writeFile(used, 'changed!');
  const mismatch = await check({ OGM_ASSETS_ROOT: library });
  expect(mismatch.code).toBe(1);
  expect(mismatch.out.join('\n')).toContain('asset inventory mismatch');
});
