import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { cleanBuild } from '../src/clean-build.js';

const dir = mkdtempSync(join(tmpdir(), 'clean-build-'));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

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
