// @vitest-environment node
import { packImportedSave, unpackImportedSave, type SaveData } from '@ogm/contracts/browser';
import { expect, it, onTestFinished } from 'vitest';

import { createExternalStorage, type ExternalStorageConfig } from '../storage.js';
import { makeMemfs, storageConfig } from './test-fixture.js';

const root = '/home/player';
const { compatibility } = storageConfig;

function folder(memfs: ExternalStorageConfig['memfs'], limits: Partial<ExternalStorageConfig> = {}) {
  const storage = createExternalStorage({ saveSchemaVersion: 1, compatibility, memfs, ...limits });
  onTestFinished(() => storage.dispose());
  return storage;
}

const names = async (save: SaveData<Uint8Array>) => (await unpackImportedSave(save.data)).files.map(({ path }) => path);

it('captures files nobody declared, without the excluded names', async () => {
  const storage = folder({ root, exclude: ['logs', 'cache/shaders', 'a:b'] });
  const fs = makeMemfs();
  storage.attachMemfs(fs);
  expect(await names(await storage.capture())).toEqual([]);
  for (const path of ['logs', 'cache', 'cache/shaders', 'slots']) fs.mkdir(`${root}/${path}`);
  for (const path of ['slots/2.sav', 'logs/today.txt', 'cache/shaders/1', 'cache/keep', 'logs.txt', 'a:b'])
    fs.writeFile(`${root}/${path}`, Uint8Array.of(1));
  expect(await names(await storage.capture())).toEqual(['memfs/cache/keep', 'memfs/logs.txt', 'memfs/slots/2.sav']);
});

it('makes the folder match a restored save and leaves excluded files alone', async () => {
  const first = folder({ root, exclude: ['logs'] });
  const played = makeMemfs();
  first.attachMemfs(played);
  played.mkdir(`${root}/slots`);
  played.writeFile(`${root}/slots/2.sav`, Uint8Array.of(4, 2));
  const save = await first.capture();

  const second = folder({ root, exclude: ['logs'] });
  await second.restore(save);
  const fresh = makeMemfs();
  fresh.mkdir(`${root}/logs`);
  fresh.writeFile(`${root}/logs/today.txt`, Uint8Array.of(9));
  fresh.writeFile(`${root}/default.cfg`, Uint8Array.of(8));
  second.attachMemfs(fresh);
  expect(fresh.readFile(`${root}/slots/2.sav`)).toEqual(Uint8Array.of(4, 2));
  expect(fresh.readFile(`${root}/logs/today.txt`)).toEqual(Uint8Array.of(9));
  expect(() => fresh.lstat(`${root}/default.cfg`)).toThrow(/not exist/u);
});

it('puts a file back when a restore fails after a folder took its name', async () => {
  const first = folder({ root, exclude: [] });
  const played = makeMemfs();
  first.attachMemfs(played);
  played.mkdir(`${root}/slot`);
  played.writeFile(`${root}/slot/1`, Uint8Array.of(1));
  played.writeFile(`${root}/slot/2`, Uint8Array.of(2));
  const save = await first.capture();

  const second = folder({ root, exclude: [] });
  const older = makeMemfs();
  older.writeFile(`${root}/slot`, Uint8Array.of(7));
  second.attachMemfs({
    ...older,
    writeFile(path, bytes) {
      if (path.endsWith('/slot/2')) throw new Error('disk full');
      older.writeFile(path, bytes);
    },
  });
  await expect(second.restore(save)).rejects.toThrow('disk full');
  expect(older.isFile(older.lstat(`${root}/slot`).mode)).toBe(true);
  expect(older.readFile(`${root}/slot`)).toEqual(Uint8Array.of(7));
});

it('refuses a save with a file where a folder is now, and keeps the folder', async () => {
  const files = [{ path: 'memfs/slot', bytes: Uint8Array.of(1) }];
  const data = await packImportedSave({ saveSchemaVersion: 1, compatibility, files });
  const storage = folder({ root, exclude: [] });
  const fs = makeMemfs();
  fs.mkdir(`${root}/slot`);
  fs.writeFile(`${root}/slot/1`, Uint8Array.of(7));
  storage.attachMemfs(fs);
  await expect(storage.restore({ saveSchemaVersion: 1, data })).rejects.toThrow(/not a regular file/u);
  expect(fs.readFile(`${root}/slot/1`)).toEqual(Uint8Array.of(7));
});

it('refuses a save that holds an excluded file', async () => {
  const files = [{ path: 'memfs/logs/today.txt', bytes: Uint8Array.of(1) }];
  const data = await packImportedSave({ saveSchemaVersion: 1, compatibility, files });
  await expect(folder({ root, exclude: ['logs'] }).restore({ saveSchemaVersion: 1, data })).rejects.toThrow(
    /undeclared/iu,
  );
});

it('names what it cannot save, and keeps the limits', async () => {
  const fs = makeMemfs();
  const storage = folder({ root, exclude: [] }, { byteLimit: 4, entryLimit: 2 });
  storage.attachMemfs(fs);
  fs.symlink(`${root}/link`);
  await expect(storage.capture()).rejects.toThrow(/cannot be saved: link/u);
  fs.unlink(`${root}/link`);
  fs.writeFile(`${root}/a:b`, Uint8Array.of(1));
  await expect(storage.capture()).rejects.toThrow(/cannot be saved: a:b/u);
  fs.unlink(`${root}/a:b`);
  fs.writeFile(`${root}/big`, new Uint8Array(5));
  await expect(storage.capture()).rejects.toThrow(/byte limit/u);
  for (const name of ['big', 'two', 'three']) fs.writeFile(`${root}/${name}`, Uint8Array.of(1));
  await expect(storage.capture()).rejects.toThrow(/quota/u);
});

it('rejects unclear declarations and a filesystem that cannot list a folder', async () => {
  const both = { root, files: ['a'], exclude: [] } as unknown as ExternalStorageConfig['memfs'];
  expect(() => folder(both)).toThrow(/either files or exclude/u);
  for (const path of ['', '/logs', 'logs/', '../logs'])
    expect(() => folder({ root, exclude: [path] })).toThrow('Invalid excluded MEMFS path');
  const storage = folder({ root, exclude: [] });
  storage.attachMemfs({ ...makeMemfs(), readdir: undefined });
  await expect(storage.capture()).rejects.toThrow(/readdir/u);
});
