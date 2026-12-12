import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { CatalogSearchBusyError, withFullCatalogSearchLock } from '../src/catalog-search-lock.js';
import { CATALOG_SNAPSHOT_PATH, searchCatalogue } from '../src/catalog-snapshot.js';
import { INDEX_PATH } from '../src/index-constants.js';

it.each([false, true])(
  'refuses a second cold search through a symlink (index directory exists: %s)',
  async (indexed) => {
    const directory = mkdtempSync(join(tmpdir(), 'catalog-search-lock-'));
    try {
      const root = join(directory, 'catalogue');
      const alias = join(directory, 'alias');
      mkdirSync(root);
      if (indexed) mkdirSync(join(root, 'index'));
      symlinkSync(root, alias, 'junction');
      vi.stubEnv(process.platform === 'win32' ? 'TEMP' : 'TMPDIR', directory);

      const release = Promise.withResolvers<void>();
      const failed = new Error('catalogue scan failed');
      const first = withFullCatalogSearchLock(root, async () => {
        await release.promise;
        throw failed;
      });
      const failure = expect(first).rejects.toBe(failed);
      try {
        await expect(searchCatalogue(alias, { words: 'orc' }, 1)).rejects.toBeInstanceOf(CatalogSearchBusyError);
        expect(existsSync(join(root, INDEX_PATH))).toBe(false);
        expect(existsSync(join(root, CATALOG_SNAPSHOT_PATH))).toBe(false);
      } finally {
        release.resolve();
        await failure;
      }

      await expect(withFullCatalogSearchLock(alias, async () => 'released')).resolves.toBe('released');
    } finally {
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
