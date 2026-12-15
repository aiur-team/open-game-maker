import { spawnSync } from 'node:child_process';
import { chmodSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { FileImportStore } from '../../src/external-import/flow-store.js';
import { initialImport, planImport } from '../../src/external-import/flow.js';
import { tempDir } from '../helpers.js';

async function fixture() {
  const dir = join(tempDir(), 'operator', 'imports');
  const store = new FileImportStore(dir);
  const plan = await planImport(
    { upstreamUrl: 'https://github.com/example/fixture', slug: 'synthetic-fixture', title: 'Synthetic fixture' },
    async () => ({
      source: { repository: 'example/fixture', id: 17, revision: 'a'.repeat(40) },
      treeDigest: 'b'.repeat(64),
      files: {},
      evidenceDigests: {},
      unsupported: false,
      evidence: async () => ({}),
    }),
  );
  const record = initialImport(plan);
  store.save(record);
  return { dir, store, record, path: join(dir, `${plan.id}.json`) };
}

it('atomically replaces a private record and leaves no temporary files', async () => {
  const { dir, store, record, path } = await fixture();
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(store.read(record.view.id)).toEqual(record);

  const previousInode = statSync(path).ino;
  record.view.revision += 1;
  store.save(record);
  expect(statSync(path).ino).not.toBe(previousInode);
  expect(store.read(record.view.id)).toEqual(record);
  expect(readdirSync(dir)).toEqual([`${record.view.id}.json`]);
});

it('refuses unsafe paths, permissions and oversized records', async () => {
  const { dir, store, record, path } = await fixture();
  const id = record.view.id;
  expect(() => store.read('../private')).toThrow('invalid import run ID');
  chmodSync(path, 0o644);
  expect(() => store.read(id)).toThrow('operator-owned private files');
  chmodSync(path, 0o600);
  writeFileSync(path, Buffer.alloc(256 * 1024 + 1));
  expect(() => store.read(id)).toThrow('size limit');
  const alias = join(tempDir(), 'alias');
  symlinkSync(dir, alias);
  expect(() => new FileImportStore(alias).read(id)).toThrow('operator-owned private directory');
});

it.skipIf(spawnSync('flock', ['--version'], { stdio: 'ignore' }).status !== 0)(
  'serializes workers for the same run and releases the lock after a failed operation',
  async () => {
    const { dir, record, store } = await fixture();
    const secondWorker = new FileImportStore(dir);
    const id = record.view.id;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = store.lock(id, async () => {
      await gate;
      throw new Error('stage failed');
    });
    const competingWork = vi.fn(async () => {});
    try {
      await expect(secondWorker.lock(id, competingWork)).rejects.toMatchObject({ code: 'import_busy' });
      expect(competingWork).not.toHaveBeenCalled();
    } finally {
      release();
      await expect(held).rejects.toThrow('stage failed');
    }
    await expect(secondWorker.lock(id, async () => 'resumed')).resolves.toBe('resumed');
    expect(statSync(join(dir, `${id}.lock`)).mode & 0o777).toBe(0o600);
  },
);
