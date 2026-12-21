import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { liveBuildScript } from '../src/live-script.js';

const root = mkdtempSync(join(tmpdir(), 'gm-live-script-'));
afterEach(() => rmSync(join(root, 'package.json'), { force: true }));
const scripts = (value: Record<string, string>) =>
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: value }));

it('gives a folder game its lighter build:live so a live generation skips the full build', () => {
  scripts({ build: 'tsc --noEmit && vite build', 'build:live': 'vite build' });
  expect(liveBuildScript(root, false)).toEqual({ name: 'build:live', script: 'vite build' });
});

it('keeps games without a usable build:live on their build script', () => {
  scripts({ build: 'vite build' });
  expect(liveBuildScript(root, false)).toEqual({ name: 'build', script: 'vite build' });
  scripts({ build: 'vite build', 'build:live': '' });
  expect(liveBuildScript(root, false)).toEqual({ name: 'build', script: 'vite build' });
});

it('never lets a sandboxed fork swap its reviewed build for build:live', () => {
  scripts({ build: 'vite build', 'build:live': 'echo skipped' });
  expect(liveBuildScript(root, true)).toEqual({ name: 'build', script: 'vite build' });
});
