import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';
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

  await writeFile(inventory, committed);
  const library = tempDir('portable-library-');
  await writeFile(join(library, 'catalog.json'), JSON.stringify({ packs: [], inspiration: [] }));
  const changed = join(library, 'packs/uncarded/1/extracted');
  await mkdir(changed, { recursive: true });
  await writeFile(join(changed, 'new.txt'), 'changed host asset');
  const mismatch = await check({ OGM_ASSETS_ROOT: library });
  expect(mismatch.code).toBe(1);
  expect(mismatch.out.join('\n')).toContain('asset inventory mismatch');
});
