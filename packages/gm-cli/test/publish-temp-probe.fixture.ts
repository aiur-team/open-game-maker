import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, inject, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';

const prefixes = ['publish-', 'gm-cli-', 'gm-lib-', 'ogm-api-blobs-', 'ogm-api-games-', 'ogm-api-private-'];
let failedDirs: string[] = [];
let skippedDirs: string[] = [];
let timedOutDir: string;

it('creates a directory and intentionally fails', () => {
  failedDirs = prefixes.map((prefix) => testTempDir(`${prefix}failure-`));
  throw new Error('intentional publish cleanup failure');
});

it('removes the failed test directory', () => {
  expect(failedDirs).toHaveLength(prefixes.length);
  expect(failedDirs.every((dir) => !existsSync(dir))).toBe(true);
});

it('creates a directory and intentionally skips', ({ skip }) => {
  skippedDirs = prefixes.map((prefix) => testTempDir(`${prefix}skip-`));
  skip();
});

it('removes the skipped test directory', () => {
  expect(skippedDirs).toHaveLength(prefixes.length);
  expect(skippedDirs.every((dir) => !existsSync(dir))).toBe(true);
});

it('intentionally times out before a late write', async () => {
  timedOutDir = testTempDir('publish-timeout-');
  const root = inject('testTempControlRoot');
  // Model a worker that takes time to stop after Vitest sends SIGTERM.
  process.on('SIGTERM', () => {});
  while (!existsSync(join(root, 'probe-teardown-started'))) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  mkdirSync(join(timedOutDir, 'late-write'), { recursive: true });
  writeFileSync(join(root, 'probe-late-write'), 'done');
  process.exit(0);
}, 25);

it('removes the timed-out test directory before the worker resumes', () => {
  expect(existsSync(timedOutDir)).toBe(false);
});
