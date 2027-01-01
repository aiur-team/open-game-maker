import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished, vi } from 'vitest';

import { readLatestInventoryCache, writeInventoryCache } from '../src/inventory-snapshot-cache-disk.js';

it('names a cache folder that others can write to once, and keeps quiet about one that is not there yet', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const shared = mkdtempSync(join(homedir(), 'inventory-cache-refused-'));
  onTestFinished(() => rmSync(shared, { recursive: true, force: true }));
  const cache = join(shared, 'inventory');
  expect(await readLatestInventoryCache(cache, '/library')).toBeNull();
  expect(warn).not.toHaveBeenCalled();

  chmodSync(shared, 0o775);
  expect(await readLatestInventoryCache(cache, '/library')).toBeNull();
  expect(await writeInventoryCache(cache, '/library', 'a'.repeat(64), [], '{}')).toBeNull();
  expect(warn.mock.calls).toEqual([
    [
      `asset inventory cache ${cache} is not used: ${shared} must be a folder of this account that no other account can write to`,
    ],
  ]);
});
