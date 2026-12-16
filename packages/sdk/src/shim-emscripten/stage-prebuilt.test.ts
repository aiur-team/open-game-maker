// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { emscriptenArtifactDigest, emscriptenStage } from './stage.js';

const contents = {
  'fixture.js': 'var Fixture = /* patch me */ 1;',
  'fixture.wasm': Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0),
  'game.love': 'fixture payload',
};
const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const entries = Object.entries(contents).map(([path, bytes]) => ({ path, sha256: digest(bytes) }));
const config = {
  version: 1 as const,
  sourceRevision: '1'.repeat(40),
  artifactSha256: emscriptenArtifactDigest(entries),
  mount: 'runtime/prebuilt',
  stage: { sourceDir: 'compiled', publicDir: 'public' },
  canvasId: 'game',
  viewport: { width: 320, height: 180 },
  audio: 'openal' as const,
  input: { jump: { kind: 'key' as const, code: 'Space', key: ' ', keyCode: 32 } },
  runtime: {
    kind: 'prebuilt' as const,
    glue: 'fixture.js',
    wasm: 'fixture.wasm',
    factoryGlobal: 'Fixture',
    patches: [{ anchor: '/* patch me */', replacement: '/* patched */', what: 'fixture hook' }],
    pause: 'pauseMainLoop' as const,
    saveRoot: '/ogm-save',
    payloads: [{ path: '/game.love', file: 'game.love' }],
  },
};
const pins = {
  upstreamVersion: config.sourceRevision,
  inputs: entries.map(({ path, sha256 }) => ({ path: `compiled/${path}`, sha256 })),
};
let root: string;
const cwd = process.cwd();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ogm-prebuilt-stage-'));
  await mkdir(join(root, 'compiled'));
  for (const [path, bytes] of Object.entries(contents)) await writeFile(join(root, 'compiled', path), bytes);
  process.chdir(root);
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(root, { recursive: true, force: true });
});

it('patches pinned glue and reports the output digest for repeat stages', async () => {
  const result = await emscriptenStage.stage(config, pins);
  const patched = 'var Fixture = /* patched */ 1;';
  expect(await readFile('public/runtime/prebuilt/fixture.js', 'utf8')).toBe(patched);
  expect(result.outputs.find((file) => file.path.endsWith('/fixture.js'))?.sha256).toBe(digest(patched));
  expect(await emscriptenStage.stage(config, pins)).toEqual(result);
});

it.each([false, true])('preserves a UTF-8 byte-order mark with patches=%s', async (patched) => {
  const original = '\uFEFFvar Fixture = /* patch me */ 1;';
  await writeFile('compiled/fixture.js', original);
  const updated = entries.map((entry) =>
    entry.path === 'fixture.js' ? { ...entry, sha256: digest(original) } : entry,
  );
  const value = {
    ...config,
    artifactSha256: emscriptenArtifactDigest(updated),
    runtime: { ...config.runtime, patches: patched ? config.runtime.patches : [] },
  };
  const updatedPins = { ...pins, inputs: updated.map(({ path, sha256 }) => ({ path: `compiled/${path}`, sha256 })) };
  const result = await emscriptenStage.stage(value, updatedPins);
  const expected = patched ? original.replace('/* patch me */', '/* patched */') : original;
  expect(await readFile('public/runtime/prebuilt/fixture.js')).toEqual(Buffer.from(expected));
  expect(result.outputs.find((file) => file.path.endsWith('/fixture.js'))?.sha256).toBe(digest(expected));
});

it('rejects a missing patch anchor without publishing an output', async () => {
  const broken = {
    ...config,
    runtime: { ...config.runtime, patches: [{ anchor: 'missing', replacement: '', what: 'fixture hook' }] },
  };
  await expect(emscriptenStage.stage(broken, pins)).rejects.toThrow('fixture hook');
  expect(await readdir('public/runtime')).toEqual([]);
});

it('rejects patched glue larger than the host script limit before publishing', async () => {
  const source = `${'x'.repeat(16 * 1024 * 1024 - 2)}a`;
  await writeFile('compiled/fixture.js', source);
  const updatedEntries = entries.map((entry) =>
    entry.path === 'fixture.js' ? { ...entry, sha256: digest(source) } : entry,
  );
  const large = {
    ...config,
    artifactSha256: emscriptenArtifactDigest(updatedEntries),
    runtime: { ...config.runtime, patches: [{ anchor: 'a', replacement: 'abc', what: 'oversized hook' }] },
  };
  const updatedPins = {
    ...pins,
    inputs: updatedEntries.map(({ path, sha256 }) => ({ path: `compiled/${path}`, sha256 })),
  };
  await expect(emscriptenStage.stage(large, updatedPins)).rejects.toThrow(/stage size limit/i);
  expect(await readdir('public/runtime')).toEqual([]);
});

it('rejects payloads above the runtime budget before publishing', async () => {
  await truncate('compiled/game.love', 64 * 1024 * 1024 + 1);
  await expect(emscriptenStage.stage(config, pins)).rejects.toThrow(/payload.*byte limit/i);
  expect(await readdir('public/runtime')).toEqual([]);
});

it('rejects duplicate payload files before staging', async () => {
  const duplicate = {
    ...config,
    runtime: {
      ...config.runtime,
      payloads: [...config.runtime.payloads, { path: '/other.love', file: 'game.love' }],
    },
  };
  await expect(emscriptenStage.stage(duplicate, pins)).rejects.toThrow(/duplicate/i);
  expect(await readdir(root)).toEqual(['compiled']);
});

it('rejects bindings that emit the same legacy key code', async () => {
  const first = { code: 'Space', key: ' ', keyCode: 32 };
  const second = { code: 'KeyX', key: 'x', keyCode: 32 };
  const duplicate = {
    ...config,
    input: { one: { kind: 'key' as const, ...first }, two: { kind: 'key' as const, ...second } },
  };
  await expect(emscriptenStage.stage(duplicate, pins)).rejects.toThrow(/duplicate key binding/i);
  expect(await readdir(root)).toEqual(['compiled']);
});

it('accepts distinct arrow and keypad bindings', async () => {
  const distinct = {
    ...config,
    input: {
      arrow: { kind: 'key' as const, code: 'ArrowUp', key: 'ArrowUp', keyCode: 38 },
      numpad: { kind: 'key' as const, code: 'Numpad8', key: '8', keyCode: 104 },
    },
  };
  await expect(emscriptenStage.stage(distinct, pins)).resolves.toMatchObject({
    upstreamVersion: config.sourceRevision,
  });
});

it.each(['/aux', '/file.', '/CON'])('rejects a nonportable payload destination %s before staging', async (path) => {
  const invalid = { ...config, runtime: { ...config.runtime, payloads: [{ path, file: 'game.love' }] } };
  await expect(emscriptenStage.stage(invalid, pins)).rejects.toThrow(/portable absolute MEMFS path/i);
  expect(await readdir(root)).toEqual(['compiled']);
});
