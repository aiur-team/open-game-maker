import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv } from '@ogm/config';
import { packImportedSave, unpackImportedSave } from '@ogm/contracts/browser';
import { build } from 'esbuild';
import { expect, it } from 'vitest';

/* The built runner: it serves the bundled host page from dist/. */
import { runConformance } from '../dist/runner.js';
import { formatSave, parseSave } from '../src/json.js';
import { MANIFEST } from './fake-session.js';

const software =
  loadEnv('gm', { GM_VERIFY_SOFTWARE_GL: { kind: 'bool', required: false } }).GM_VERIFY_SOFTWARE_GL === true;
const external = fileURLToPath(new URL('../../sdk/dist/external/index.js', import.meta.url));
const contracts = fileURLToPath(import.meta.resolve('@ogm/contracts/browser'));
const compatibility = { upstream: 'a', engine: 'a', game: 'a', mods: [], shim: 'a', format: 'a', namespace: 'a' };
const manifest = {
  ...MANIFEST,
  id: 'finished-fixture',
  inputs: { actions: {} },
  capabilities: ['external-game'],
  palette: { categories: [], items: [] },
  tools: [],
};

/* A counter that an engine of its own would draw, with files of its own in the save. It reads them before it starts. */
const GAME = `
import { bootExternalGame } from ${JSON.stringify(external)};
import { packImportedSave, unpackImportedSave } from ${JSON.stringify(contracts)};
const canvas = document.querySelector('canvas');
const paint = canvas.getContext('2d');
let count = 0, frame = 0, running = false;
const draw = () => {
  if (!running) return;
  count += 1;
  for (let x = 0; x < 40; x += 1) { paint.fillStyle = 'hsl(' + (x * 9 + count) % 360 + ' 80% 50%)'; paint.fillRect(x * 8, 0, 8, 200); }
  frame = requestAnimationFrame(draw);
};
const run = (on) => { cancelAnimationFrame(frame); running = on; if (on) draw(); };
const save = async () => ({
  saveSchemaVersion: 3,
  data: await packImportedSave({
    saveSchemaVersion: 3,
    compatibility: ${JSON.stringify(compatibility)},
    files: [{ path: 'user/count', bytes: Uint8Array.of(Math.min(count, 255)) }],
  }),
});
void bootExternalGame({
  manifest: ${JSON.stringify(manifest)},
  build: __GM_BUILD__,
  adapter: {
    input: { bindings: {}, disableNativeReaders: () => () => {}, release() {} },
    start(context) { run(true); context.firstFrame(); },
    pause: () => run(false),
    resume: () => run(true),
    dispose: () => run(false),
    state: () => ({ tick: count }),
    save: {
      saveSchemaVersion: 3,
      empty: save,
      capture: save,
      canCapture: () => true,
      async restore({ data }) {
        const file = (await unpackImportedSave(data)).files.find(({ path }) => path === 'user/count');
        if (!file) throw new Error('not a save of this game');
        count = file.bytes[0];
      },
      dispose() {},
    },
  },
});`;

async function finished(root: string, kind: 'test' | 'published'): Promise<string> {
  const dir = join(root, kind);
  mkdirSync(dir);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><canvas width="320" height="200"></canvas><script type="module" src="./main.js"></script>',
  );
  await build({
    stdin: { contents: GAME, resolveDir: root },
    bundle: true,
    format: 'esm',
    minifySyntax: true,
    outfile: join(dir, 'main.js'),
    define: { __GM_BUILD__: JSON.stringify(kind) },
    logLevel: 'silent',
  });
  return dir;
}

it('checks a finished folder that saves through its own save port', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gm-sdk-finished-'));
  const gameDir = await finished(root, 'test');
  const publishedDir = await finished(root, 'published');
  const outDir = join(root, 'out');
  const first = await runConformance({ gameDir, publishedDir, outDir, softwareGl: software });
  const failed = first.checks.filter((check) => check.status === 'fail');
  expect(failed).toEqual([]);
  const passed = first.checks.filter((check) => check.status === 'pass').map((check) => check.id);
  expect(passed).toEqual(expect.arrayContaining(['C1', 'C3', 'C5', 'C6', 'C8']));
  const saved = parseSave(readFileSync(join(outDir, 'save.json'), 'utf8'));
  expect(saved.saveSchemaVersion).toBe(3);
  expect((await unpackImportedSave(saved.data as Uint8Array)).files[0]!.path).toBe('user/count');

  const again = await runConformance({ gameDir, previousDir: outDir, softwareGl: software });
  const status = (id: string) => again.checks.find((check) => check.id === id)?.status;
  expect([status('C4'), status('C8')]).toEqual(['pass', 'unchecked']);

  const empty = await packImportedSave({ saveSchemaVersion: 3, compatibility, files: [] });
  writeFileSync(join(outDir, 'save.json'), formatSave({ saveSchemaVersion: 3, data: empty }));
  const foreign = await runConformance({ gameDir, previousDir: outDir, softwareGl: software });
  expect(foreign.checks.find((check) => check.id === 'C4')).toMatchObject({
    status: 'fail',
    detail: expect.stringContaining('did not start from the previous save v3'),
  });
});
