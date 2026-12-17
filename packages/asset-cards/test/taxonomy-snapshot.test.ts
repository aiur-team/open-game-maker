import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';
import { ATLAS_PACK, ATLAS_VERSION, atlasDatabasePath } from '../src/atlas.js';
import { libraryFileFingerprint } from '../src/taxonomy-snapshot.js';

it('detects manifest, uncarded-tree and atlas changes during a backfill', async () => {
  const root = await mkdtemp(join(tmpdir(), 'taxonomy-snapshot-'));
  try {
    const extracted = join(root, 'packs/sample/1/extracted/nested');
    await mkdir(extracted, { recursive: true });
    await writeFile(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'sample', version: '1' }] }));
    const manifest = join(root, 'packs/sample/pack.json');
    await writeFile(manifest, '{}');
    const first = await libraryFileFingerprint(root);
    await writeFile(join(extracted, 'new.png'), 'image');
    const second = await libraryFileFingerprint(root);
    expect(second).not.toBe(first);
    await writeFile(manifest, '{"changed":true}');
    const third = await libraryFileFingerprint(root);
    expect(third).not.toBe(second);
    const atlas = atlasDatabasePath(root);
    await mkdir(dirname(atlas), { recursive: true });
    await writeFile(atlas, 'atlas');
    expect(await libraryFileFingerprint(root)).not.toBe(third);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('ignores the atlas shared-memory file, which reading a WAL database rewrites', async () => {
  const root = await mkdtemp(join(tmpdir(), 'taxonomy-snapshot-'));
  try {
    const atlas = atlasDatabasePath(root);
    await mkdir(dirname(atlas), { recursive: true });
    await writeFile(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: ATLAS_PACK, version: ATLAS_VERSION }] }),
    );
    await writeFile(atlas, 'atlas');
    await writeFile(`${atlas}-shm`, 'before');
    const before = await libraryFileFingerprint(root);
    await writeFile(`${atlas}-shm`, 'rewritten by a reader');
    expect(await libraryFileFingerprint(root)).toBe(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

it('ignores a scratch file created and removed in a pack folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'taxonomy-snapshot-'));
  try {
    const pack = join(root, 'packs/sample');
    await mkdir(join(pack, '1/extracted'), { recursive: true });
    await writeFile(join(pack, 'pack.json'), '{}');
    await writeFile(join(root, 'catalog.json'), JSON.stringify({ packs: [{ id: 'sample', version: '1' }] }));
    const before = await libraryFileFingerprint(root);
    await writeFile(join(pack, '.write-probe'), '');
    await rm(join(pack, '.write-probe'));
    expect(await libraryFileFingerprint(root)).toBe(before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
