import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { runCommand, type RunCommand } from '@ogm/core-release';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { corePinRecord } from '../src/core-pin-record.js';
import { WORKSPACE_ROOT } from '../src/files.js';
import {
  newGameStarterDirectory,
  readNewGameStarter,
  renderNewGameRepository,
  writeNewGameStarter,
} from '../src/index.js';
import { buildNewGameStarter } from '../src/new-game-build.js';

const SHA = 'a'.repeat(40);
const ARCHIVE = 'vendor/core/aaaaaaaaaaaa/gm-sdk.tgz';
const work: string[] = [];
const scratch = () => {
  const directory = mkdtempSync(join(tmpdir(), 'new-game-'));
  work.push(directory);
  return directory;
};
afterEach(() => work.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

/** This checkout, whatever is being edited in it. */
const run: RunCommand = async (file, args, options) =>
  args[0] === 'status' ? { code: 0, stdout: '', stderr: '' } : runCommand(file, args, options);

/** Prepares a starter from the real templates, with the slow core build replaced by one archive. */
async function prepared(engine: string) {
  const asked: { packages: readonly string[]; manifest: string; lock: string }[] = [];
  const directory = scratch();
  const result = await buildNewGameStarter({
    templateRef: `game-${engine}@1`,
    scratch: directory,
    run,
    build: async ({ packages, template }) => {
      asked.push({ packages, ...template! });
      const files = [
        { path: 'vendor/core.json', content: '{}' },
        { path: ARCHIVE, content: Buffer.from([0, 255, 1]) },
      ];
      const pinned = { ...(JSON.parse(template!.manifest) as object), pinned: true };
      const written = [
        ...files,
        { path: 'package.json', content: JSON.stringify(pinned) },
        { path: 'pnpm-lock.yaml', content: 'pinned lock\n' },
      ];
      for (const { path, content } of written) {
        mkdirSync(dirname(join(directory, 'game', path)), { recursive: true });
        writeFileSync(join(directory, 'game', path), content);
      }
      return corePinRecord(SHA, files);
    },
  });
  return { ...result, asked: asked[0]! };
}

describe.each([
  ['2d', 'phaser'],
  ['3d', 'three'],
])('a repository around game-%s', (engine, library) => {
  it('keeps the template and stands alone, with core pinned', async () => {
    const { starter } = await prepared(engine);
    const { files, labels } = renderNewGameRepository(starter, { slug: 'lantern', repo: 'studio/lantern' });
    const text = (path: string) => String(files.find((file) => file.path === path)?.content);
    const paths = files.map(({ path }) => path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(
      expect.arrayContaining([
        '.aiur/config.example',
        '.github/workflows/ci.yml',
        'AGENTS.md',
        'assets.lock.json',
        'eslint.config.mjs',
        'index.html',
        'src/main.ts',
        'vendor/core.json',
      ]),
    );
    expect(JSON.parse(text('package.json'))).toMatchObject({
      name: 'lantern',
      pinned: true,
      dependencies: { [library]: expect.any(String) },
      scripts: { build: expect.any(String), test: 'vitest run', lint: expect.any(String) },
    });
    expect(text('pnpm-lock.yaml')).toBe('pinned lock\n');
    expect(files.find(({ path }) => path === ARCHIVE)?.content).toEqual(new Uint8Array([0, 255, 1]));
    // Nothing points at the workspace the template came from.
    const tsconfig = JSON.parse(text('tsconfig.json'));
    expect(tsconfig).not.toHaveProperty('extends');
    expect(tsconfig).not.toHaveProperty('references');
    expect(tsconfig.compilerOptions.strict).toBe(true);
    expect(text('.aiur/config.example')).toContain('studio/lantern');
    expect(text('AGENTS.md')).toContain('# lantern: notes for coding agents');
    expect(labels.map(({ name }) => name)).toContain('agent:todo');
  });

  it("is pinned with the versions of core's own lockfile", async () => {
    const { asked } = await prepared(engine);
    expect([...asked.packages].sort()).toEqual(['@gm/sdk', '@ogm/contracts']);
    const { importers } = parse(asked.lock) as { importers: Record<string, { dependencies: object }> };
    expect(Object.keys(importers)).toEqual(['.']);
    expect(importers['.']!.dependencies).toHaveProperty(library);
  });
});

it('replaces a stored starter whole and reads back the same bytes', async () => {
  const home = scratch();
  const directory = newGameStarterDirectory(home, 'game-2d@1');
  await expect(readNewGameStarter(directory)).rejects.toThrow('gm games new-game-starter');
  const { starter } = await prepared('2d');
  await writeNewGameStarter(directory, {
    ...starter,
    vendor: [{ path: 'vendor/old.tgz', content: new Uint8Array(1) }],
  });
  await writeNewGameStarter(directory, starter);
  const stored = await readNewGameStarter(directory);
  const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : 1);
  expect({ ...stored, vendor: stored.vendor.sort(byPath) }).toEqual({
    ...starter,
    vendor: [...starter.vendor].sort(byPath),
  });
  expect(readdirSync(dirname(directory))).toEqual(['game-2d']);
  expect(() => newGameStarterDirectory(home, '../game-2d@1')).toThrow('unknown template ref');
});

it('refuses a core checkout with local changes', async () => {
  const dirty: RunCommand = async (file, args, options) =>
    args[0] === 'status' ? { code: 0, stdout: ' M package.json', stderr: '' } : runCommand(file, args, options);
  await expect(
    buildNewGameStarter({ templateRef: 'game-2d@1', scratch: scratch(), coreRoot: WORKSPACE_ROOT, run: dirty }),
  ).rejects.toThrow('local changes');
});
