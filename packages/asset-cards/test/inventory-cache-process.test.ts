import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, it } from 'vitest';

import { createLibraryInventory } from '../src/inventory-snapshot.js';
import { inventoryCacheDirectory } from '../src/inventory-snapshot-cache-disk.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const moduleUrl = pathToFileURL(fileURLToPath(new URL('../dist/inventory-snapshot.js', import.meta.url))).href;
const childScript = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [moduleUrl, root, manifest, cacheDir, mode] = process.argv.slice(1);
const read = fs.createReadStream;
const hashed = [];
fs.createReadStream = (path, ...args) => {
  if (String(path).startsWith(root + '/')) {
    hashed.push(String(path));
    if (mode === 'cached' || mode === 'fresh' || mode === 'refresh') throw new Error('unexpected rehash');
  }
  return read(path, ...args);
};
syncBuiltinESMExports();
const { createLibraryInventory, parseLibraryInventory, verifyLibraryInventory } = await import(moduleUrl);
try {
  if (mode === 'refresh') await createLibraryInventory(root, [], { cacheDir });
  else await verifyLibraryInventory(root, parseLibraryInventory(fs.readFileSync(manifest, 'utf8')),
      { cacheDir, fresh: mode === 'fresh' || mode === 'changed' });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
console.log(JSON.stringify(hashed));
`;

it('keeps the default cache inside the directory hidden from game builds', () => {
  const path = relative(join(homedir(), '.cache', 'ogm', 'assets'), inventoryCacheDirectory());
  expect(path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)).toBe(true);
});

it('reuses protected file hashes across Node processes and revalidates nested changes for release', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inventory-process-library-'));
  const cacheDir = mkdtempSync(join(homedir(), 'inventory-process-cache-'));
  const asset = join(root, 'packs/example/1/extracted/file.txt');
  mkdirSync(join(root, 'packs/example/1/extracted'), { recursive: true });
  writeFileSync(
    join(root, 'catalog.json'),
    JSON.stringify({ packs: [{ id: 'example', version: '1', files: 1 }], inspiration: [] }),
  );
  writeFileSync(
    join(root, 'packs/example/pack.json'),
    JSON.stringify({ id: 'example', current: '1', versions: { '1': { extracted_files: 1 } } }),
  );
  writeFileSync(asset, 'original');
  writeFileSync(join(root, 'packs/example/1/hash-manifest.txt'), `${digest('original')}  8  file.txt\n`);
  const text = await createLibraryInventory(root, [], { cacheDir });
  const manifest = join(cacheDir, 'game-inventory.json');
  writeFileSync(manifest, text, { mode: 0o600 });
  const run = (mode: string) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', childScript, moduleUrl, root, manifest, cacheDir, mode], {
      encoding: 'utf8',
      env: { ...process.env, HOME: homedir() },
    });

  expect(run('cached')).toMatchObject({ status: 0, stdout: '[]\n' });
  expect(run('fresh')).toMatchObject({ status: 0, stdout: '[]\n' });
  expect(run('refresh')).toMatchObject({ status: 0, stdout: '[]\n' });
  const file = readdirSync(cacheDir).find((name) => name.endsWith('.cache'))!;
  const cacheFile = join(cacheDir, file);
  const original = readFileSync(cacheFile, 'utf8');
  const altered = JSON.parse(original);
  altered.stamps[0].path = '../outside';
  writeFileSync(cacheFile, JSON.stringify(altered));
  expect(run('cached').status).toBe(1);
  writeFileSync(cacheFile, original);
  renameSync(cacheFile, `${cacheFile}.saved`);
  symlinkSync(manifest, cacheFile);
  expect(run('cached').status).toBe(1);
  unlinkSync(cacheFile);
  renameSync(`${cacheFile}.saved`, cacheFile);
  chmodSync(cacheFile, 0o644);
  expect(run('cached').status).toBe(1);
  chmodSync(cacheFile, 0o600);

  writeFileSync(asset, 'modified');
  const changed = run('changed');
  expect(changed.status).toBe(1);
  expect(changed.stderr).toContain('inventory mismatch');
  expect(JSON.parse(changed.stdout)).toEqual([asset]);
});
