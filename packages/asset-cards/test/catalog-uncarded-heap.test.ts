import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { expect, it } from 'vitest';

import { loadCatalog } from '../src/index.js';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const settledHeap = () => {
  gc();
  gc();
  return process.memoryUsage().heapUsed;
};

const FILES = 3000;

function library(files: number): string {
  const root = mkdtempSync(join(tmpdir(), 'catalog-uncarded-heap-'));
  const extracted = join(root, 'packs', 'vendor-fantasy-pack', '2024-06-01', 'extracted');
  mkdirSync(extracted, { recursive: true });
  for (let i = 0; i < files; i++) {
    const dir = join(extracted, 'Assets', `Category_${i % 20}`, `Sub Folder ${i % 7}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sprite_item_name_${i}.png`), '');
  }
  writeFileSync(
    join(root, 'packs', 'vendor-fantasy-pack', 'pack.json'),
    JSON.stringify({
      versions: {
        '2024-06-01': { usage_rights: { uses: ['in-game'], audience: 'public', redistribution: 'in-build' } },
      },
    }),
  );
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({
      packs: [{ id: 'vendor-fantasy-pack', title: 'Fantasy', vendor: 'V', version: '2024-06-01', card: null }],
    }),
  );
  return root;
}

// The prod catalogue holds ~416k uncarded files, ~690 MB of the API heap before #2133.
// Concatenation trees in ids, paths and media URLs plus per-file empty arrays made up most of it.
it('keeps each uncarded pack file small in the loaded catalogue', { timeout: 120_000 }, async () => {
  const empty = library(0);
  const root = library(FILES);
  try {
    // Load once without files first, so lazy module state and caches are not counted against the files.
    await loadCatalog(empty);
    const before = settledHeap();
    const catalogue = await loadCatalog(root);
    const perFile = (settledHeap() - before) / FILES;
    expect(catalogue.assets).toHaveLength(FILES);
    const local = 'Assets/Category_1/Sub Folder 1/sprite_item_name_1.png';
    const id = `t1:vendor-fantasy-pack/file-${createHash('sha256').update(local).digest('hex').slice(0, 24)}@2024-06-01`;
    const media = `/api/catalog/assets/${encodeURIComponent(id)}/media`;
    const asset = catalogue.assets.find((candidate) => candidate.id === id)!;
    // Compaction must not change what callers see.
    expect(asset).toMatchObject({
      title: 'sprite item name 1',
      tags: [],
      usedIn: [],
      clips: [],
      previews: { thumb: `${media}/thumb`, source: `${media}/source` },
    });
    // Media and recovered paths are built on read (#2133 second pass): API JSON and media lookups see the same values.
    expect(JSON.parse(JSON.stringify(asset)).previews).toEqual({ thumb: `${media}/thumb`, source: `${media}/source` });
    const recovered = catalogue.recovered.get(id)!;
    expect(recovered.rights).toBe(asset.rights);
    expect(recovered.previews).toEqual({ thumb: `packs/vendor-fantasy-pack/2024-06-01/extracted/${local}` });
    expect(recovered.sourcePath).toBe(`packs/vendor-fantasy-pack/2024-06-01/extracted/${local}`);

    // Image files, search preparation included: about 1.56 KB each; 1.9 KB with stored media URLs and source paths,
    // 2.7 KB before #2133.
    expect(perFile).toBeLessThan(1750);
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
