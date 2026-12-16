// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emscriptenArtifactDigest, emscriptenStage } from './stage.js';
import { testConfig } from './test-config.js';

const wasm = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);
const files: Record<string, string | Uint8Array> = {
  'fixture.mjs': 'export default async () => ({});',
  'fixture.wasm': wasm,
  'fixture.data': 'fixture bytes',
};
const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const entries = Object.entries(files).map(([path, data]) => ({ path, sha256: digest(data) }));
const config = { ...testConfig, artifactSha256: emscriptenArtifactDigest(entries) };
const pins = {
  upstreamVersion: config.sourceRevision,
  inputs: entries.map(({ path, sha256 }) => ({ path: `compiled/${path}`, sha256 })),
};

describe('emscriptenStage', () => {
  let root: string;
  const cwd = process.cwd();

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ogm-emscripten-test-'));
    await mkdir(join(root, 'compiled'));
    for (const [path, data] of Object.entries(files)) await writeFile(join(root, 'compiled', path), data);
    process.chdir(root);
  });

  afterEach(async () => {
    process.chdir(cwd);
    await rm(root, { recursive: true, force: true });
  });

  it('stages the pinned matching bytes atomically and reports a repeatable inventory', async () => {
    await mkdir('public');
    await writeFile('public/logo.txt', 'other game content');
    const manifest = await emscriptenStage.stage(config, pins);
    expect(manifest).toEqual({
      upstreamVersion: config.sourceRevision,
      outputs: entries.map(({ path, sha256 }) => ({ path: `public/runtime/sdl/${path}`, sha256 })),
    });
    expect(await readFile('public/runtime/sdl/fixture.wasm')).toEqual(Buffer.from(wasm));
    expect(await readFile('public/logo.txt', 'utf8')).toBe('other game content');
    await expect(emscriptenStage.stage(config, pins)).resolves.toEqual(manifest);
  });

  it.each([
    '../fixture.mjs',
    '/fixture.mjs',
    'https://cdn.invalid/fixture.mjs',
    '%2e%2e/fixture.mjs',
    'dir\\fixture.mjs',
  ])('rejects non-local factory %s before staging anything', async (factory) => {
    await expect(emscriptenStage.stage({ ...config, files: { ...config.files, factory } }, pins)).rejects.toThrow(
      /relative POSIX path/u,
    );
    expect(await readdir(root)).toEqual(['compiled']);
  });

  it('rejects a changed runtime byte without leaving a partial destination', async () => {
    await writeFile('compiled/fixture.data', 'changed');
    await expect(emscriptenStage.stage(config, pins)).rejects.toThrow('file digest does not match: fixture.data');
    expect(await readdir('public/runtime')).toEqual([]);
  });

  it('does not write through symlinked output directories or read from linked inputs', async () => {
    await mkdir('other');
    await symlink('other', 'public', 'dir');
    await expect(emscriptenStage.stage(config, pins)).rejects.toThrow('requires a plain directory');
    expect(await readdir('other')).toEqual([]);
    await rm('public');
    await writeFile('other/fixture.mjs', files['fixture.mjs']!);
    await rm('compiled/fixture.mjs');
    await symlink('../other/fixture.mjs', 'compiled/fixture.mjs');
    await expect(emscriptenStage.stage(config, pins)).rejects.toThrow('requires a regular file');
  });

  it('rejects a mismatched upstream revision and extra pins', async () => {
    await expect(emscriptenStage.stage(config, { ...pins, upstreamVersion: 'other' })).rejects.toThrow(
      'upstream revision',
    );
    await expect(emscriptenStage.stage(config, { ...pins, inputs: [...pins.inputs, pins.inputs[0]!] })).rejects.toThrow(
      'artifact pin does not match',
    );
  });

  it('preserves a populated destination with different bytes', async () => {
    await emscriptenStage.stage(config, pins);
    await writeFile('public/runtime/sdl/fixture.data', 'other run');
    await expect(emscriptenStage.stage(config, pins)).rejects.toThrow('file digest does not match: fixture.data');
    expect(await readFile('public/runtime/sdl/fixture.data', 'utf8')).toBe('other run');
  });
});
