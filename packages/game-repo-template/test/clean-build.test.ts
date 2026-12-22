import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';

import { cleanBuild } from '../src/clean-build.js';

const dir = mkdtempSync(join(tmpdir(), 'clean-build-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('leaves only what this build writes, and keeps the old files until it has', async () => {
  const path = (file: string) => join(dir, file);
  mkdirSync(path('dist/chunks'), { recursive: true });
  const old = new Date(Date.now() - 60_000);
  for (const file of [
    'tsconfig.tsbuildinfo',
    'dist/.tsbuildinfo',
    'dist/index.js',
    'dist/removed.d.ts',
    'dist/chunks/old.js',
  ]) {
    writeFileSync(path(file), 'old');
    utimesSync(path(file), old, old);
  }
  await cleanBuild([{ dir }, { dir: path('never-built') }], async () => {
    // Build info would let tsc skip files that an earlier commit wrote differently.
    expect(existsSync(path('tsconfig.tsbuildinfo'))).toBe(false);
    expect(existsSync(path('dist/.tsbuildinfo'))).toBe(false);
    expect(readFileSync(path('dist/index.js'), 'utf8')).toBe('old');
    writeFileSync(path('dist/index.js'), 'new');
    writeFileSync(path('dist/chunks/new.js'), 'new');
  });
  expect(readFileSync(path('dist/index.js'), 'utf8')).toBe('new');
  expect(existsSync(path('dist/chunks/new.js'))).toBe(true);
  expect(existsSync(path('dist/removed.d.ts'))).toBe(false);
  expect(existsSync(path('dist/chunks/old.js'))).toBe(false);
});

it('keeps a file written the moment the build starts', async () => {
  const instant = join(dir, 'instant');
  const names = Array.from({ length: 200 }, (_, index) => `${index}.js`);
  mkdirSync(join(instant, 'dist'), { recursive: true });
  for (const name of names) {
    // Rewritten and brand new files alternate. Each round lands on a different point of the file system's clock tick.
    if (names.indexOf(name) % 2) writeFileSync(join(instant, 'dist', name), 'old');
    await cleanBuild([{ dir: instant }], async () => writeFileSync(join(instant, 'dist', name), 'new'));
    expect(existsSync(join(instant, 'dist', name)), name).toBe(true);
  }
});
