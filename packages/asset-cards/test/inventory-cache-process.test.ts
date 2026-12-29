import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { expect, it, onTestFinished } from 'vitest';

import { createLibraryInventory } from '../src/inventory-snapshot.js';
import { inventoryCacheDirectory } from '../src/inventory-snapshot-cache-disk.js';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const moduleUrl = pathToFileURL(fileURLToPath(new URL('../dist/inventory-snapshot.js', import.meta.url))).href;
const childScript = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const [moduleUrl, checks] = process.argv.slice(1);
const read = fs.createReadStream;
let hashed = [];
fs.createReadStream = (path, ...args) => {
  hashed.push(String(path));
  return read(path, ...args);
};
syncBuiltinESMExports();
const { createLibraryInventory, parseLibraryInventory, verifyLibraryInventory } = await import(moduleUrl);
const results = [];
for (const { mode, root, cacheDir, text } of JSON.parse(checks)) {
  hashed = [];
  let error;
  try {
    if (mode === 'refresh') await createLibraryInventory(root, [], { cacheDir, assetIds: ['t1:example/file@1'] });
    else await verifyLibraryInventory(root, parseLibraryInventory(text),
        { cacheDir, fresh: mode === 'fresh' || mode === 'changed' });
  } catch (caught) {
    error = caught.message;
  }
  results.push({ hashed: hashed.sort(), error });
}
console.log(JSON.stringify(results));
`;

/** A library of its own for one check, with its file hashes already cached on disk by this process. */
async function cachedLibrary(mode: string) {
  const root = mkdtempSync(join(tmpdir(), `inventory-process-library-${mode}-`));
  const cacheDir = mkdtempSync(join(homedir(), `inventory-process-cache-${mode}-`));
  onTestFinished(() => {
    for (const path of [root, cacheDir]) rmSync(path, { recursive: true, force: true });
  });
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
  const text = await createLibraryInventory(root, [], { cacheDir, assetIds: ['t1:example/file@1'] });
  const cacheFile = join(
    cacheDir,
    readdirSync(cacheDir).find((name) => name.endsWith('.cache'))!,
  );
  return { mode, root, cacheDir, text, asset, cacheFile };
}

type Check = Awaited<ReturnType<typeof cachedLibrary>>;

/**
 * Run the checks in one new Node process and list the files each one hashed. Loading the module is most of a process's
 * cost, so a process per check took this test past five seconds on a busy machine (#3249). Separate libraries and
 * caches keep one check from using what an earlier one left in memory.
 */
function inNewProcess(checks: Check[]): { hashed: string[]; error?: string }[] {
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', childScript, moduleUrl, JSON.stringify(checks)],
    {
      encoding: 'utf8',
      // eslint-disable-next-line no-restricted-properties -- the child process inherits this environment
      env: { ...process.env, HOME: homedir() },
    },
  );
  expect(child.status, child.stderr).toBe(0);
  return JSON.parse(child.stdout);
}

it('keeps the default cache inside the directory hidden from game builds', () => {
  const path = relative(join(homedir(), '.cache', 'ogm', 'assets'), inventoryCacheDirectory());
  expect(path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)).toBe(true);
});

it('reuses protected file hashes across Node processes and revalidates nested changes for release', async () => {
  const trusted = [await cachedLibrary('cached'), await cachedLibrary('fresh'), await cachedLibrary('refresh')];
  const altered = await cachedLibrary('altered');
  const linked = await cachedLibrary('linked');
  const loose = await cachedLibrary('loose');
  const contents = JSON.parse(readFileSync(altered.cacheFile, 'utf8'));
  contents.stamps[0].path = '../outside';
  writeFileSync(altered.cacheFile, JSON.stringify(contents));
  renameSync(linked.cacheFile, `${linked.cacheFile}.saved`);
  symlinkSync(`${linked.cacheFile}.saved`, linked.cacheFile);
  chmodSync(loose.cacheFile, 0o644);

  const everyFile = ({ root, asset }: Check) => [
    join(root, 'catalog.json'),
    asset,
    join(root, 'packs/example/1/hash-manifest.txt'),
    join(root, 'packs/example/pack.json'),
  ];
  expect(inNewProcess([...trusted, altered, linked, loose])).toEqual([
    ...trusted.map(() => ({ hashed: [] })),
    { hashed: everyFile(altered) },
    { hashed: everyFile(linked) },
    { hashed: everyFile(loose) },
  ]);

  for (const { asset } of trusted) writeFileSync(asset, 'modified');
  expect(inNewProcess(trusted.map((library) => ({ ...library, mode: 'changed' })))).toEqual(
    trusted.map(({ asset }) => ({ hashed: [asset], error: expect.stringContaining('inventory mismatch') })),
  );
});
