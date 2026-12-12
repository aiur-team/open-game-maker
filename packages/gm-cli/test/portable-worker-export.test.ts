import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { Worker } from 'node:worker_threads';

import { portableBundleSchema } from '@ogm/contracts';
import { expect, it } from 'vitest';

import { packPak, unpackPak } from '../src/handheld/pack.js';
import { gm, tempDir } from './helpers.js';
import { portableFixture } from './portable-export-fixture.js';

it('checks, exports and packs the declared worker under the name the game starts', async () => {
  const { cwd, manifest } = await portableFixture();
  const worker = { entry: 'src/mini/cpu-worker.ts', file: 'cpu-worker.mjs' };
  await mkdir(join(cwd, 'src/mini'));
  await mkdir(join(cwd, 'design'), { recursive: true });
  await writeFile(
    join(cwd, 'gm.manifest.json'),
    JSON.stringify({
      ...manifest,
      portable: { ...manifest.portable, entries: { mini: { ...manifest.portable.entries!.mini, worker } } },
    }),
  );
  await writeFile(join(cwd, 'src/main.mini.js'), `host.worker.start(${JSON.stringify(worker.file)});`);
  await writeFile(join(cwd, 'tsconfig.json'), JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }));
  await writeFile(
    join(cwd, 'src/mini/tsconfig.json'),
    JSON.stringify({ extends: '../../tsconfig.json', compilerOptions: { useDefineForClassFields: false } }),
  );
  await writeFile(
    join(cwd, worker.entry),
    `import type { ActionFrame } from '@ogm/contracts';
import { type GameModule } from '@ogm/contracts/browser';
export type { Profile } from '@ogm/contracts';
import { apply } from './calculate.js';
export const moduleUrl = import.meta.url;
const calculate = await Promise.resolve(apply);
globalThis.onmessage = ({ data }) => globalThis.postMessage(calculate(data));`,
  );
  await writeFile(
    join(cwd, 'src/mini/calculate.ts'),
    `import settings from '../../design/worker.json' with { type: 'json' };
let multiplier = 0;
class Settings {}
Object.defineProperty(Settings.prototype, 'multiplier', { set(value: number) { multiplier = value; } });
class WorkerSettings extends Settings { multiplier = settings.multiplier; }
new WorkerSettings();
export const apply = (value: number) => value * multiplier;`,
  );
  const settings = join(cwd, 'design/worker.json');
  await writeFile(settings, JSON.stringify({ multiplier: 2 }));

  const check = await gm(['check', 'portable', '--profile', 'mini', '--json'], { cwd });
  expect(check.code, [...check.out, ...check.err].join('\n')).toBe(0);
  const staging = tempDir('gm-mini-worker-');
  const out = join(staging, 'bundle');
  const result = await gm(['export', '--profile', 'mini', '--out', out, '--json'], { cwd });
  expect(result.code, [...result.out, ...result.err].join('\n')).toBe(0);
  const portable = portableBundleSchema.parse(JSON.parse(await readFile(join(out, 'portable.json'), 'utf8')));
  expect(portable).toMatchObject({ worker: worker.file });
  const sourceWorker = join(out, 'game', worker.file);
  const workerBytes = await readFile(sourceWorker);
  const script = await readFile(join(out, 'game/game.js'));
  const budget = JSON.parse(await readFile(join(out, 'budget-report.json'), 'utf8'));
  expect(budget.bootBytes).toBe(script.length + workerBytes.length + (budget.assets?.bootBytes ?? 0));
  const files = await readdir(join(out, 'game'), { recursive: true, withFileTypes: true });
  const included = await Promise.all(
    files.filter((entry) => entry.isFile()).map((entry) => readFile(join(entry.parentPath, entry.name))),
  );
  expect(budget.bundleBytes).toBe(included.reduce((total, entry) => total + entry.length, 0));

  const pak = join(staging, 'game.ogmpak');
  await packPak(out, pak);
  const unpacked = join(staging, 'unpacked');
  const packed = await unpackPak(pak, unpacked);
  expect(JSON.parse(await readFile(join(unpacked, 'portable.json'), 'utf8'))).toMatchObject({ worker: worker.file });
  expect(packed.files[worker.file]).toEqual({
    sha256: createHash('sha256').update(workerBytes).digest('hex'),
    size: workerBytes.length,
  });
  expect(await readFile(join(unpacked, worker.file))).toEqual(workerBytes);
  let started: string | undefined;
  runInNewContext(await readFile(join(unpacked, 'game.js'), 'utf8'), {
    host: {
      worker: {
        start(file: string) {
          started = file;
        },
      },
    },
  });
  expect(started).toBe(worker.file);
  const harness = join(staging, 'thread.mjs');
  await writeFile(
    harness,
    `import { parentPort, workerData } from 'node:worker_threads';
globalThis.postMessage = (data) => parentPort.postMessage(data);
const worker = await import(workerData);
if (worker.moduleUrl !== workerData) throw new Error('Expected an ES module with its packed URL');
parentPort.on('message', (data) => globalThis.onmessage({ data }));`,
  );
  const thread = new Worker(harness, { workerData: pathToFileURL(join(unpacked, worker.file)).href });
  try {
    const reply = once(thread, 'message', { signal: AbortSignal.timeout(5_000) });
    thread.postMessage(21);
    await expect(reply).resolves.toEqual([42]);
  } finally {
    await thread.terminate();
  }

  await rename(sourceWorker, join(out, worker.file));
  const invalid = join(staging, 'invalid.ogmpak');
  await expect(packPak(out, invalid)).rejects.toThrow(`missing its declared worker game/${worker.file}`);
  await expect(access(invalid)).rejects.toThrow();

  await writeFile(settings, JSON.stringify({ multiplier: 3 }));
  const next = join(staging, 'next');
  const updated = await gm(['export', '--profile', 'mini', '--out', next, '--json'], { cwd });
  expect(updated.code, [...updated.out, ...updated.err].join('\n')).toBe(0);
  expect(JSON.parse(await readFile(join(next, 'portable.json'), 'utf8')).buildId).not.toBe(portable.buildId);
  expect(await readFile(join(next, 'game', worker.file))).not.toEqual(workerBytes);
});
